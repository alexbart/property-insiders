import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import { postRent } from '../src/modules/finance/finance-posting';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const app = createApp();
const path = '/api/finance/payment-captures';
const get = (id: string, suffix = '') =>
  request(app)
    .get(path + suffix)
    .set('x-test-user', id);
const post = (id: string, suffix = '') =>
  request(app)
    .post(path + suffix)
    .set('x-test-user', id);
const evidence = () => ({
  code: randomUUID().replace(/-/g, ''),
  amount: '10000.00',
  transactionAt: new Date(Date.now() - 86400000).toISOString(),
});
const capture = (
  actor: string,
  input: ReturnType<typeof evidence>,
  key: string = randomUUID(),
) => post(actor).set('idempotency-key', key).send(input);

async function account(name = 'ADMIN') {
  await prisma.role.createMany({ data: [{ name }], skipDuplicates: true });
  const role = await prisma.role.findUniqueOrThrow({ where: { name } });
  return prisma.user.create({
    data: {
      supabaseId: randomUUID(),
      email: `${randomUUID()}@example.test`,
      userRoles: { create: { roleId: role.id } },
    },
  });
}

it('captures a third-party receipt and confirms it without allocating rent or exposing it to the tenant', async () => {
  const [maker, checker, portal, manager, landlord] = await Promise.all([
    account(),
    account(),
    account('TENANT'),
    account('PROPERTY_MANAGER'),
    account('LANDLORD'),
  ]);
  const property = await prisma.property.create({
    data: { reference: randomUUID(), name: 'Payment fixture' },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference: 'M-Pesa fixture',
      unitType: 'ONE_BEDROOM',
      monthlyRent: '15000.00',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      reference: randomUUID(),
      firstName: 'Test',
      lastName: 'Tenant',
      phoneNumber: '+254700000001',
      userId: portal.id,
    },
  });
  const lease = await prisma.lease.create({
    data: {
      reference: randomUUID(),
      tenantId: tenant.id,
      unitId: unit.id,
      leaseType: 'PERIODIC',
      status: 'ACTIVE',
      startDate: new Date('2024-01-01'),
      activatedAt: new Date(),
      monthlyRent: '15000',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  await postRent(
    {
      leaseId: lease.id,
      amountMinor: 1500000n,
      periodStart: '2024-01-01',
      periodEnd: '2024-01-31',
      dueDate: '2024-01-01',
    },
    { id: maker.id, requestId: randomUUID() },
  );
  const input = {
    ...evidence(),
    transactionAt: '2024-01-02T00:10:00+03:00',
    suggestedLeaseId: lease.id,
    payerName: 'Independent sponsor',
    payerPhone: '+254711222333',
    accountReference: 'SPONSOR-REF',
  };
  const idempotency = randomUUID();
  const baseline = (await get(maker.id, '/summary').expect(200)).body;
  const requestId = randomUUID();
  const { body: original } = await capture(maker.id, input, idempotency)
    .set('x-request-id', requestId)
    .expect(201);
  expect(original.status).toBe('PENDING_CONFIRMATION');
  expect(
    (
      await capture(
        maker.id,
        { ...input, code: input.code.toUpperCase() },
        idempotency,
      ).expect(201)
    ).body.id,
  ).toBe(original.id);
  await capture(maker.id, { ...input, amount: '2.00' }, idempotency).expect(
    409,
  );
  expect(
    (
      await post(maker.id, '/duplicate-check')
        .send({ code: input.code })
        .expect(200)
    ).body,
  ).toEqual({ duplicate: true });
  const pending = (await get(maker.id, '/' + original.id).expect(200)).body;
  const pendingSummary = (await get(maker.id, '/summary').expect(200)).body;
  expect(pendingSummary).toMatchObject({
    pending: baseline.pending + 1,
    recognised: baseline.recognised,
    unallocated: baseline.unallocated,
  });
  expect(pending).toMatchObject({
    suggestedTenantId: tenant.id,
    allocated: '0.00',
    unallocated: '0.00',
    netRecognisedAmount: '0.00',
  });
  expect(pending.events[0].requestId).toBe(requestId);
  const search = await post(maker.id, '/search')
    .send({ search: 'Independent sponsor' })
    .expect(200);
  expect(search.body.total).toBe(1);
  expect(JSON.stringify(search.body)).not.toContain('Independent sponsor');
  expect(JSON.stringify(search.body)).not.toContain(input.payerPhone);
  expect(JSON.stringify(search.body)).not.toContain(input.code.toUpperCase());
  for (const actor of [portal, manager, landlord]) {
    await get(actor.id).expect(403);
    await capture(actor.id, evidence()).expect(403);
  }
  await request(app).get(path).expect(401);
  await post(maker.id, `/${original.id}/confirm`)
    .send({ verified: true })
    .expect(403);
  await post(checker.id, `/${original.id}/confirm`)
    .send({ verified: false })
    .expect(400);
  const confirm = () =>
    post(checker.id, `/${original.id}/confirm`).send({ verified: true });
  const outcomes = await Promise.all([confirm(), confirm()]);
  expect(outcomes.map((response) => response.status)).toEqual([200, 200]);
  const detail = (await get(maker.id, '/' + original.id).expect(200)).body;
  expect(new Date(detail.transactionAt).toISOString()).toBe('2024-01-01T21:10:00.000Z');
  expect(detail).toMatchObject({
    status: 'CONFIRMED',
    originalAmount: '10000.00',
    netRecognisedAmount: '10000.00',
    allocated: '0.00',
    unallocated: '10000.00',
    confirmedBy: checker.id,
  });
  const summary = (await get(maker.id, '/summary').expect(200)).body;
  expect(summary).toMatchObject({
    pending: baseline.pending,
    confirmed: baseline.confirmed + 1,
  });
  expect(
    BigInt(summary.unallocated.replace('.', '')) -
      BigInt(baseline.unallocated.replace('.', '')),
  ).toBe(1000000n);
  const unallocated = await get(maker.id, '?view=unallocated&status=CONFIRMED')
    .expect(200)
    .expect('Cache-Control', 'no-store');
  expect(unallocated.body.rows).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: original.id })]),
  );
  expect(
    detail.events.filter(
      (event: { action: string }) => event.action === 'PAYMENT_CONFIRMED',
    ),
  ).toHaveLength(1);
  const charge = (
    await request(app)
      .get(`/api/leases/${lease.id}/financial-summary`)
      .set('x-test-user', portal.id)
      .expect(200)
  ).body;
  expect(charge.balances).toMatchObject({
    totalOutstanding: '15000.00',
    allocations: '0.00',
  });
  await request(app)
    .get('/api/finance/payments/' + original.id)
    .set('x-test-user', portal.id)
    .expect(404);
  expect(
    await prisma.paymentAllocation.count({ where: { paymentId: original.id } }),
  ).toBe(0);
  const audit = await prisma.auditLog.findMany({
    where: { entityId: original.id },
  });
  expect(audit.find((event) => event.action === 'PAYMENT_CAPTURED')?.newValues)
    .toMatchObject({ transactionAt: '2024-01-01T21:10:00.000Z' });
  expect(JSON.stringify(audit)).not.toContain(input.payerPhone);
  expect(JSON.stringify(audit)).not.toContain(input.code.toUpperCase());
}, 20000);

it('reserves rejected identities, safely replaces wrong codes and serializes competing reviewers', async () => {
  const [maker, checker] = await Promise.all([account(), account()]);
  const input = evidence();
  const [a, b] = await Promise.all([
    capture(maker.id, input),
    capture(checker.id, input),
  ]);
  expect([a.status, b.status].sort()).toEqual([201, 409]);
  const prior = a.status === 201 ? a.body : b.body;
  const reviewer = a.status === 201 ? checker.id : maker.id;
  await post(reviewer, `/${prior.id}/reject`).send({}).expect(400);
  await post(reviewer, `/${prior.id}/reject`)
    .send({ reason: 'EVIDENCE_MISMATCH' })
    .expect(200);
  await capture(maker.id, input).expect(409);
  const correction = {
    ...evidence(),
    amount: '500.01',
    reason: 'WRONG_TRANSACTION_CODE',
  };
  const key = randomUUID();
  const replace = () =>
    post(maker.id, `/${prior.id}/replace`)
      .set('idempotency-key', key)
      .send(correction)
      .expect(201);
  const next = (await replace()).body;
  expect((await replace()).body.id).toBe(next.id);
  expect((await get(maker.id, '/' + next.id).expect(200)).body).toMatchObject({
    replacesPaymentId: prior.id,
    unidentified: true,
  });
  expect(
    await prisma.externalPaymentTransaction.count({
      where: {
        normalizedCode: input.code.toUpperCase(),
        quarantinedAt: { not: null },
      },
    }),
  ).toBe(1);
  const competing = await Promise.all([
    post(checker.id, `/${next.id}/confirm`).send({ verified: true }),
    post(checker.id, `/${next.id}/reject`).send({
      reason: 'INVALID_TRANSACTION',
    }),
  ]);
  expect(competing.map((response) => response.status).sort()).toEqual([
    200, 409,
  ]);
}, 20000);

it('rejects invalid capture inputs and rolls back required confirmation audit failures', async () => {
  const [maker, checker] = await Promise.all([account(), account()]);
  for (const amount of ['0', '1.001', '1e2', '1000000000000.00']) {
    await capture(maker.id, { ...evidence(), amount }).expect(400);
  }
  await capture(maker.id, {
    ...evidence(),
    transactionAt: '2025-02-30T00:00:00Z',
  }).expect(400);
  await capture(maker.id, {
    ...evidence(),
    transactionAt: new Date(Date.now() + 86400000).toISOString(),
  }).expect(400);
  await post(maker.id)
    .set('idempotency-key', randomUUID())
    .send({ ...evidence(), sms: 'raw message' })
    .expect(400);
  const { body: pending } = await capture(maker.id, evidence()).expect(201);
  const audit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await post(checker.id, `/${pending.id}/confirm`)
      .send({ verified: true })
      .expect(500);
  } finally {
    audit.mockRestore();
  }
  expect(
    await prisma.payment.findUnique({ where: { id: pending.id } }),
  ).toMatchObject({
    status: 'PENDING_CONFIRMATION',
    activeRecognition: false,
    confirmedBy: null,
  });
  await post(checker.id, `/${pending.id}/confirm`)
    .send({ verified: true })
    .expect(200);
  await post(maker.id, `/${pending.id}/replace`)
    .set('idempotency-key', randomUUID())
    .send({ ...evidence(), reason: 'WRONG_AMOUNT' })
    .expect(409);
});
