import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import {
  adjust,
  allocate,
  capturePayment,
  confirmPayment,
  postPenalty,
  postRent,
  reverseAllocation,
} from '../src/modules/finance/finance-posting';
import {
  dailyPenalty,
  penaltyPostingEnabled,
} from '../src/modules/finance/penalty-engine';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const base = '/v1/api/finance/penalties/charges';
const app = createApp();
const day = (offset: number) => {
  const date = new Date(nairobiDate());
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

async function user(role: string) {
  const { id } = await prisma.role.upsert({
    where: { name: role },
    create: { name: role },
    update: {},
  });
  const reference = randomUUID();
  return prisma.user.create({
    data: {
      email: reference + '@example.test',
      supabaseId: reference,
      userRoles: { create: { roleId: id } },
    },
  });
}

async function fixture() {
  const admin = await user('ADMIN');
  const portal = await user('TENANT');
  const actor = { id: admin.id, requestId: randomUUID() };
  const reference = randomUUID();
  const property = await prisma.property.create({
    data: { reference, name: reference },
  });
  const unit = await prisma.unit.create({
    data: {
      reference,
      propertyId: property.id,
      unitType: 'ONE_BEDROOM',
      monthlyRent: '100.00',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      reference,
      firstName: 'Penalty',
      lastName: 'Fixture',
      phoneNumber: '+254700000000',
      userId: portal.id,
    },
  });
  const lease = await prisma.lease.create({
    data: {
      reference,
      unitId: unit.id,
      tenantId: tenant.id,
      status: 'ACTIVE',
      leaseType: 'PERIODIC',
      activatedAt: new Date(),
      startDate: new Date('2024-01-01'),
      monthlyRent: '100.00',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  let month = 0;
  async function rent(dueOffset = -32, amountMinor = 10000n) {
    const period = '2024-' + String(++month).padStart(2, '0');
    const charge = await postRent(
      {
        leaseId: lease.id,
        amountMinor,
        periodStart: period + '-01',
        periodEnd: period + '-28',
        dueDate: day(dueOffset),
      },
      actor,
    );
    // Place a fixture on a closed ledger day. Production writers retain current-date and immutability triggers.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        "SET LOCAL session_replication_role = 'replica'",
      );
      await tx.$executeRaw`UPDATE rent_charges SET effective_date=${day(-40)}::date,
        recorded_at=${day(-40)}::date, posted_at=${day(-40)}::date WHERE id=${charge.id}`;
    });
    return charge;
  }
  const quote = (id: string, accrualDate?: string) =>
    request(app)
      .get(base + '/' + id + '/preview')
      .set('x-test-user', admin.id)
      .query(accrualDate ? { accrualDate } : {});
  const post = (
    id: string,
    draft: { accrualDate: string; fingerprint: string },
    key = randomUUID(),
  ) =>
    request(app)
      .post(base + '/' + id + '/assessments')
      .set('x-test-user', admin.id)
      .set('Idempotency-Key', key)
      .send({
        accrualDate: draft.accrualDate,
        fingerprint: draft.fingerprint,
        confirmed: true,
      });
  return { actor, admin, portal, tenant, lease, rent, quote, post };
}

it('rounds once in exact minor units and caps gross assessments per original charge', () => {
  expect(dailyPenalty(1000000n, 1000000n, 0n)).toEqual({
    rounded: 30000n,
    headroom: 1000000n,
    capped: 30000n,
  });
  expect(dailyPenalty(16n, 16n, 0n).rounded).toBe(0n);
  expect(dailyPenalty(17n, 17n, 0n).rounded).toBe(1n);
  expect(dailyPenalty(50n, 50n, 0n).rounded).toBe(2n);
  expect(dailyPenalty(10000n, 10000n, 9800n).capped).toBe(200n);
  expect(dailyPenalty(10000n, 10000n, 10000n).capped).toBe(0n);
  expect(dailyPenalty(0n, 10000n, 0n).capped).toBe(0n);
});

it('previews after the grace period and never posts on hosted or production deployments', async () => {
  const f = await fixture();
  const grace = await f.rent(-31);
  const first = await f.rent(-32);
  const tiny = await f.rent(-32, 16n);
  expect((await f.quote(grace.id).expect(200)).body).toMatchObject({
    status: 'IN_GRACE',
    proposedPenalty: '0.00',
  });
  const { body } = await f.quote(first.id).expect(200);
  expect(body).toMatchObject({
    status: 'ELIGIBLE',
    proposedPenalty: '3.00',
    principal: '100.00',
    accrualDate: day(-1),
    graceEnd: day(-2),
    postingEnabled: false,
  });
  expect((await f.quote(tiny.id).expect(200)).body.status).toBe(
    'ROUNDS_TO_ZERO',
  );
  await f.quote(first.id, day(0)).expect(400);
  await f.post(first.id, body).expect(403);
  vi.stubEnv('PENALTY_POSTING_ENABLED', 'true');
  expect(
    penaltyPostingEnabled(
      'postgresql://postgres@example.pooler.supabase.com:6543/postgres',
    ),
  ).toBe(false);
  vi.stubEnv('VERCEL', '1');
  await f.post(first.id, body).expect(403);
  vi.stubEnv('VERCEL', undefined);
  vi.stubEnv('NODE_ENV', 'production');
  expect(penaltyPostingEnabled()).toBe(false);
  await f.post(first.id, body).expect(403);
  expect(
    await prisma.penaltyEntry.count({ where: { rentChargeId: first.id } }),
  ).toBe(0);

  for (const access of [
    f.portal,
    await user('PROPERTY_MANAGER'),
    await user('LANDLORD'),
  ]) {
    await request(app).get(base).set('x-test-user', access.id).expect(403);
    await request(app)
      .get(base + '/' + first.id + '/preview')
      .set('x-test-user', access.id)
      .expect(403);
  }
});

it('posts atomically once, preserves history, and never restores cap room after a waiver', async () => {
  vi.stubEnv('PENALTY_POSTING_ENABLED', 'true');
  const f = await fixture();
  const charge = await f.rent();
  const separate = await f.rent();
  const prior = await postPenalty(
    {
      rentChargeId: charge.id,
      principalMinor: 10000n,
      amountMinor: 9800n,
      rate: '0.03',
      policyVersion: 'fixture',
    },
    f.actor,
  );
  await adjust(
    { penaltyEntryId: prior.id },
    { direction: 'CREDIT', amountMinor: 5000n, reason: 'Fixture waiver' },
    f.actor,
  );
  const { body } = await f.quote(charge.id).expect(200);
  expect(body).toMatchObject({
    grossAssessed: '98.00',
    capHeadroom: '2.00',
    proposedPenalty: '2.00',
  });
  expect((await f.quote(separate.id).expect(200)).body.proposedPenalty).toBe(
    '3.00',
  );
  const key = randomUUID();
  const audit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Fixture audit failure'));
  await f.post(charge.id, body, key).expect(500);
  audit.mockRestore();
  expect(
    await prisma.penaltyEntry.count({ where: { rentChargeId: charge.id } }),
  ).toBe(1);

  const outcomes = await Promise.all([
    f.post(charge.id, body, key),
    f.post(charge.id, body, key),
  ]);
  expect(outcomes.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(outcomes[0]!.body.assessment).toEqual(outcomes[1]!.body.assessment);
  const { assessment } = outcomes[0]!.body;
  expect(assessment).toMatchObject({
    accrualDate: day(-1),
    effectiveDate: day(0),
    amount: '2.00',
  });
  await f
    .post(charge.id, { ...body, fingerprint: 'a'.repeat(64) }, key)
    .expect(409);
  await f.post(charge.id, body).expect(409);
  expect(
    await prisma.auditLog.count({
      where: { action: 'PENALTY_POSTED', entityId: assessment.id },
    }),
  ).toBe(1);
  expect((await f.quote(charge.id).expect(200)).body).toMatchObject({
    status: 'ALREADY_ASSESSED',
    capHeadroom: '0.00',
  });
  const history = await request(app)
    .get(base + '/' + charge.id + '/history')
    .set('x-test-user', f.admin.id)
    .expect(200);
  expect(history.body.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: assessment.id,
        calculation: expect.objectContaining({
          principal: '100.00',
          capHeadroom: '2.00',
        }),
      }),
    ]),
  );
  const portal = await request(app)
    .get('/v1/api/finance/summary')
    .set('x-test-user', f.portal.id)
    .expect(200);
  expect(portal.body.balances).toMatchObject({
    rentOutstanding: '200.00',
    penaltyOutstanding: '50.00',
  });
  const receipt = await capturePayment(
    {
      method: 'CASH',
      amountMinor: 200n,
      transactionAt: new Date(day(-2)),
    },
    f.actor,
  );
  const confirmed = await confirmPayment(receipt.id, f.actor);
  await allocate(
    confirmed.id,
    { penaltyEntryId: assessment.id },
    200n,
    f.actor,
  );
  expect((await f.quote(charge.id).expect(200)).body.capHeadroom).toBe('0.00');

  const independent = (await f.quote(separate.id).expect(200)).body;
  const competing = await Promise.all([
    f.post(separate.id, independent),
    f.post(separate.id, independent),
  ]);
  expect(competing.map((r) => r.status).sort()).toEqual([201, 409]);
});

it('uses closed-day principal, holds delayed linked payments and stale previews, and pauses disputed or closed leases', async () => {
  vi.stubEnv('PENALTY_POSTING_ENABLED', 'true');
  const f = await fixture();
  const charge = await f.rent();
  const partial = await capturePayment(
    {
      method: 'CASH',
      amountMinor: 4000n,
      transactionAt: new Date(day(-2)),
      suggestedTenantId: f.tenant.id,
    },
    f.actor,
  );
  const held = await f.quote(charge.id).expect(200);
  expect(held.body).toMatchObject({
    status: 'REVIEW_REQUIRED',
    principal: '100.00',
    warnings: expect.arrayContaining(['LINKED_PAYMENT_REQUIRES_REVIEW']),
  });
  const payment = await confirmPayment(partial.id, f.actor);
  const allocation = await allocate(
    payment.id,
    { rentChargeId: charge.id },
    4000n,
    f.actor,
  );
  expect((await f.quote(charge.id).expect(200)).body).toMatchObject({
    status: 'REVIEW_REQUIRED',
    principal: '100.00',
    warnings: expect.arrayContaining(['BALANCE_CHANGED_AFTER_CUTOFF']),
  });
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      "SET LOCAL session_replication_role = 'replica'",
    );
    await tx.$executeRaw`UPDATE payments SET effective_date=${day(-1)}::date, confirmed_at=${day(-1)}::date
      WHERE id=${payment.id}`;
    await tx.$executeRaw`UPDATE payment_allocations SET effective_date=${day(-1)}::date, recorded_at=${day(-1)}::date
      WHERE id=${allocation.id}`;
  });
  const preview = (await f.quote(charge.id).expect(200)).body;
  expect(preview).toMatchObject({
    status: 'ELIGIBLE',
    principal: '60.00',
    proposedPenalty: '1.80',
  });
  const older = (await f.quote(charge.id, day(-2)).expect(200)).body;
  expect(older.principal).toBe('100.00');
  await f.post(charge.id, older).expect(409);
  await request(app)
    .post('/v1/api/finance/payment-performance/reviews/' + charge.id)
    .set('x-test-user', f.admin.id)
    .send({ status: 'UNDER_REVIEW', note: 'Fixture dispute' })
    .expect(201);
  await f.post(charge.id, preview).expect(409);
  expect((await f.quote(charge.id).expect(200)).body.warnings).toContain(
    'ACTIVE_DISPUTE',
  );
  await reverseAllocation(
    allocation.id,
    'Fixture allocation reversal',
    f.actor,
  );
  const reversed = (await f.quote(charge.id).expect(200)).body;
  expect(reversed.principal).toBe('60.00');
  expect(reversed.warnings).toContain('BALANCE_CHANGED_AFTER_CUTOFF');

  await prisma.lease.update({
    where: { id: f.lease.id },
    data: { status: 'TERMINATED', actualEndDate: new Date(day(0)) },
  });
  expect((await f.quote(charge.id).expect(200)).body.warnings).toContain(
    'LEASE_STATUS_REVIEW',
  );
  expect(
    await prisma.penaltyEntry.count({ where: { rentChargeId: charge.id } }),
  ).toBe(0);
}, 20000);
