import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import {
  billingMonth,
  calculateRent,
  prorate,
} from '../src/modules/finance/billing-calculation';
import { postRent } from '../src/modules/finance/finance-posting';
import * as posting from '../src/modules/finance/finance-posting';
import {
  advanceBillingRun,
  createBillingRun,
  previewBilling,
} from '../src/modules/finance/rent-billing';
import { activate, endLease, renew } from '../src/modules/leases/lease-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const month = nairobiDate().slice(0, 7);
const { first, last } = billingMonth(month);
const contract = {
  leaseType: 'PERIODIC' as const,
  startDate: new Date(first),
  monthlyRent: '15000.00',
  depositAmount: '0.00',
  rentDueDay: 31,
  signedDate: new Date(first),
  moveInDate: new Date(first),
};

async function account(name = 'ADMIN') {
  const role = await prisma.role.upsert({
    where: { name },
    create: { name },
    update: {},
  });
  return prisma.user.create({
    data: {
      supabaseId: randomUUID(),
      email: `${randomUUID()}@example.test`,
      userRoles: { create: { roleId: role.id } },
    },
  });
}

async function fixture() {
  const reference = randomUUID();
  const property = await prisma.property.create({
    data: { reference, name: reference, status: 'ACTIVE' },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference,
      unitType: 'ONE_BEDROOM',
      monthlyRent: '1',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      reference,
      firstName: 'Billing',
      lastName: 'Fixture',
      phoneNumber: '+254700000000',
    },
  });
  const rental = await prisma.lease.create({
    data: {
      ...contract,
      reference,
      tenantId: tenant.id,
      unitId: unit.id,
      status: 'ACTIVE',
      activatedAt: new Date(),
    },
  });
  return { property, unit, tenant, rental };
}

it('prorates in exact minor units and clamps calendar boundaries', () => {
  expect(prorate(1500000n, 15)).toBe(750000n);
  expect(prorate(1500000n, 31)).toBe(1500000n);
  expect(() => prorate(1500000n, 32)).toThrow(RangeError);
  expect(prorate(15n, 1)).toBe(1n);
  expect(billingMonth('2028-02')).toEqual({
    first: '2028-02-01',
    last: '2028-02-29',
    days: 29,
  });
  expect(billingMonth('2027-02').last).toBe('2027-02-28');
});

it('previews the KES 3,800 move-in before commencement without making it billable', async () => {
  const { rental } = await fixture();
  const start = new Date('2026-12-19');
  await prisma.lease.update({
    where: { id: rental.id },
    data: {
      startDate: start,
      moveInDate: start,
      signedDate: new Date('2026-12-18'),
      activatedAt: null,
      status: 'SCHEDULED',
      monthlyRent: '3800.00',
      depositAmount: '3800.00',
      rentDueDay: 1,
    },
  });
  const selection = { month: '2026-12', leaseIds: [rental.id] };
  const breakdown = {
    periodStart: '2026-12-19',
    periodEnd: '2026-12-31',
    billableDays: 13,
    prorationDivisor: 30,
    dueDate: '2026-12-19',
    amount: '1646.67',
    moveIn: { depositAmount: '3800.00', total: '5446.67' },
  };
  expect(await previewBilling(selection, '2026-12-18')).toMatchObject({
    eligible: 0,
    total: '0.00',
    rows: [{ calculation: { ...breakdown, reason: 'LEASE_NOT_STARTED' } }],
  });
  await prisma.lease.update({
    where: { id: rental.id },
    data: { status: 'ACTIVE', activatedAt: start },
  });
  expect(await previewBilling(selection, '2026-12-19')).toMatchObject({
    eligible: 1,
    total: '1646.67',
    rows: [{ calculation: breakdown }],
  });
  const nextMonth = await previewBilling(
    { ...selection, month: '2027-01' },
    '2027-01-01',
  );
  expect(nextMonth.total).toBe('3800.00');
  expect(nextMonth.rows[0]?.calculation).not.toHaveProperty('moveIn');
  expect(await prisma.rentCharge.count({ where: { leaseId: rental.id } })).toBe(
    0,
  );
});

it('counts calendar days across month lengths and prefers the actual lease end', async () => {
  const { rental } = await fixture();
  for (const [month, day, expectedDays, amount] of [
    ['2027-02', 15, 14, '7000.00'],
    ['2028-02', 15, 15, '7500.00'],
    ['2026-09', 15, 16, '8000.00'],
    ['2026-10', 31, 1, '500.00'],
  ] as const) {
    const date = `${month}-${day}`;
    const start = new Date(date);
    const lease = {
      ...rental,
      startDate: start,
      moveInDate: start,
      signedDate: start,
    };
    expect(calculateRent(lease, month, date)).toMatchObject({
      billableDays: expectedDays,
      amount,
    });
    expect(
      calculateRent({ ...lease, actualEndDate: start }, month, date),
    ).toMatchObject({
      billableDays: 1,
      amount: '500.00',
    });
  }
});

it('blocks administrator self-approval and retries of legacy historical runs', async () => {
  const { rental } = await fixture();
  const admin = await account();
  const historic = '2024-01';
  const app = createApp();
  const selection = {
    month: historic,
    leaseIds: [rental.id],
    recoveryReason: 'Legacy self-approval reference',
  };
  const post = (suffix: string) =>
    request(app)
      .post('/api/finance/billing/' + suffix)
      .set('x-test-user', admin.id);
  const { body: preview } = await post('preview').send(selection).expect(200);
  expect(preview).toMatchObject({
    eligible: 0,
    rows: [{ calculation: { reason: 'HISTORICAL_RECOVERY_DISABLED' } }],
  });
  await post('generate')
    .set('Idempotency-Key', 'historical-disabled')
    .send({
      ...selection,
      fingerprint: preview.fingerprint,
      verifiedTerms: true,
    })
    .expect(403);
  const old = await prisma.rentBillingRun.create({
    data: {
      month: historic,
      requesterId: admin.id,
      trigger: 'MANUAL_SINGLE',
      requestKey: randomUUID(),
      fingerprint: 'legacy',
      selection,
      items: { create: { leaseId: rental.id, calculation: {} } },
    },
  });
  await post(`runs/${old.id}/retry`).expect(403);
  expect(
    await prisma.rentBillingRunItem.findFirst({ where: { runId: old.id } }),
  ).toMatchObject({ status: 'PENDING', attempts: 0 });
  expect(await prisma.rentCharge.count({ where: { leaseId: rental.id } })).toBe(
    0,
  );
});

it('requires explicit production scope and refuses another property', async () => {
  const { property, rental } = await fixture();
  const outside = await fixture();
  const actor = { id: (await account()).id, requestId: randomUUID() };
  const selection = { month, leaseIds: [rental.id] };
  const preview = await previewBilling(selection);
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('RENT_BILLING_FIRST_MONTH', '');
  vi.stubEnv('RENT_BILLING_PROPERTY_ID', '');
  try {
    await expect(
      createBillingRun(selection, actor, randomUUID(), preview.fingerprint),
    ).rejects.toThrow(/approved month and property scope/);
    vi.stubEnv('RENT_BILLING_FIRST_MONTH', month);
    vi.stubEnv('RENT_BILLING_PROPERTY_ID', outside.property.id);
    await expect(
      createBillingRun(selection, actor, randomUUID(), preview.fingerprint),
    ).rejects.toThrow(/approved month and property scope/);
    vi.stubEnv('RENT_BILLING_PROPERTY_ID', property.id);
    const run = await createBillingRun(
      selection,
      actor,
      randomUUID(),
      preview.fingerprint,
    );
    vi.stubEnv('RENT_BILLING_PROPERTY_ID', outside.property.id);
    await expect(advanceBillingRun(run.id, actor)).rejects.toThrow(
      /approved month and property scope/,
    );
    expect(
      await prisma.rentCharge.count({ where: { leaseId: rental.id } }),
    ).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('records separate terms, overlap and scope outcomes without posting', async () => {
  const actor = { id: (await account()).id, requestId: randomUUID() };
  async function prepare() {
    const data = await fixture();
    const selection = {
      month,
      propertyId: data.property.id,
      leaseIds: [data.rental.id],
    };
    const preview = await previewBilling(selection);
    const run = await createBillingRun(
      selection,
      actor,
      randomUUID(),
      preview.fingerprint,
    );
    return { ...data, run };
  }
  const [terms, overlap, scope] = await Promise.all([
    prepare(),
    prepare(),
    prepare(),
  ]);
  await prisma.lease.update({
    where: { id: terms.rental.id },
    data: { monthlyRent: '23.99' },
  });
  await postRent(
    {
      leaseId: overlap.rental.id,
      periodStart: first,
      periodEnd: first,
      dueDate: first,
      amountMinor: 120n,
    },
    actor,
  );
  const outside = await fixture();
  await prisma.unit.update({
    where: { id: scope.unit.id },
    data: { propertyId: outside.property.id },
  });
  for (const [run, reason] of [
    [terms.run, 'CONTRACT_TERMS_CHANGED'],
    [overlap.run, 'RENT_OVERLAP'],
    [scope.run, 'SCOPE_CHANGED'],
  ] as const) {
    expect(await advanceBillingRun(run.id, actor)).toMatchObject({
      status: 'COMPLETED_WITH_ERRORS',
      total: '0.00',
    });
    expect(
      await prisma.rentBillingRunItem.findFirst({ where: { runId: run.id } }),
    ).toMatchObject({
      status: 'FAILED',
      reason,
      processedRequestId: actor.requestId,
      chargeId: null,
      attempts: 1,
    });
    await advanceBillingRun(
      run.id,
      { ...actor, requestId: randomUUID() },
      true,
    );
    expect(
      await prisma.rentBillingRunItem.findFirst({ where: { runId: run.id } }),
    ).toMatchObject({ attempts: 1, reason });
  }
}, 20000);

it('distinguishes exhausted concurrency retries from unexpected errors', async () => {
  const actor = { id: (await account()).id, requestId: randomUUID() };
  for (const [error, reason] of [
    [
      new Prisma.PrismaClientKnownRequestError('private-db-detail', {
        code: 'P2034',
        clientVersion: 'test',
      }),
      'DATABASE_CONCURRENCY',
    ],
    [new Error('private-posting-error'), 'UNEXPECTED_POSTING_ERROR'],
  ] as const) {
    const { rental } = await fixture();
    const selection = { month, leaseIds: [rental.id] };
    const run = await createBillingRun(
      selection,
      actor,
      randomUUID(),
      (await previewBilling(selection)).fingerprint,
    );
    const failing = vi
      .spyOn(posting, 'postLockedRent')
      .mockRejectedValue(error);
    try {
      await advanceBillingRun(run.id, actor);
      expect(
        await prisma.rentBillingRunItem.findFirst({ where: { runId: run.id } }),
      ).toMatchObject({
        status: 'FAILED',
        reason,
        processedRequestId: actor.requestId,
      });
      expect(
        await prisma.rentCharge.count({ where: { leaseId: rental.id } }),
      ).toBe(0);
    } finally {
      failing.mockRestore();
    }
  }
}, 20000);

it.each([
  { period: 'full month', partial: false, total: '15000.00' },
  { period: 'partial month', partial: true, total: '500.00' },
])(
  'previews and posts only rent once for a $period',
  async ({ partial, total }) => {
    const { rental } = await fixture();
    if (partial) {
      await prisma.lease.update({
        where: { id: rental.id },
        data: { endDate: new Date(first), depositAmount: '3800.00' },
      });
    }
    const admin = await account();
    const manager = await account('PROPERTY_MANAGER');
    const app = createApp();
    const selection = { month, leaseIds: [rental.id] };
    const path = '/api/finance/billing';
    const post = (url: string, id: string) =>
      request(app).post(url).set('x-test-user', id);
    await post(path + '/preview', manager.id)
      .send(selection)
      .expect(403);
    const { body: preview } = await post(path + '/preview', admin.id)
      .send(selection)
      .expect(200);
    expect(preview).toMatchObject({ eligible: 1, total });
    expect(preview.rows[0].calculation).toMatchObject({
      periodStart: first,
      periodEnd: partial ? first : last,
      dueDate: last,
    });
    expect(
      await prisma.rentCharge.count({ where: { leaseId: rental.id } }),
    ).toBe(0);
    const generate = () =>
      post(`/api/leases/${rental.id}/rent-charges/generate`, admin.id).set(
        'Idempotency-Key',
        'manual',
      );
    await generate()
      .send({ ...selection, verifiedTerms: true, fingerprint: '0'.repeat(64) })
      .expect(409);
    const { body: generated } = await generate()
      .send({
        ...selection,
        verifiedTerms: true,
        fingerprint: preview.fingerprint,
      })
      .expect(200);
    expect(generated).toMatchObject({
      status: 'COMPLETED',
      total,
      counts: { GENERATED: 1 },
    });
    expect(
      (
        await generate()
          .send({
            ...selection,
            verifiedTerms: true,
            fingerprint: preview.fingerprint,
          })
          .expect(200)
      ).body.id,
    ).toBe(generated.id);
    const charge = await prisma.rentCharge.findFirstOrThrow({
      where: { leaseId: rental.id },
    });
    expect(charge.billingSnapshot).toMatchObject({
      billingRunId: generated.id,
      monthlyRent: '15000.00',
    });
    expect(
      await prisma.auditLog.count({
        where: { entityId: charge.id, action: 'RENT_CHARGE_POSTED' },
      }),
    ).toBe(1);
    await request(app).get('/api/internal/rent-billing/tick').expect(404);
  },
);

it('retries failed items without counting or reposting a rolled-back financial entry', async () => {
  const { rental } = await fixture();
  const actor = { id: (await account()).id, requestId: randomUUID() };
  const selection = { month, leaseIds: [rental.id] };
  const preview = await previewBilling(selection);
  const run = await createBillingRun(
    selection,
    actor,
    randomUUID(),
    preview.fingerprint,
  );
  const audit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    expect(await advanceBillingRun(run.id, actor)).toMatchObject({
      status: 'COMPLETED_WITH_ERRORS',
      total: '0.00',
    });
    expect(
      await prisma.rentCharge.count({ where: { leaseId: rental.id } }),
    ).toBe(0);
    expect(
      await prisma.rentBillingRunItem.findFirst({ where: { runId: run.id } }),
    ).toMatchObject({
      status: 'FAILED',
      reason: 'AUDIT_FAILED',
      processedRequestId: actor.requestId,
      chargeId: null,
    });
  } finally {
    audit.mockRestore();
  }
  expect(await advanceBillingRun(run.id, actor, true)).toMatchObject({
    status: 'COMPLETED',
    total: '15000.00',
  });
  expect(await advanceBillingRun(run.id, actor, true)).toMatchObject({
    counts: { GENERATED: 1 },
  });
});

it('serializes billing with activation, termination and renewal on the same unit', async () => {
  const { rental, tenant, unit } = await fixture();
  const actor = { id: (await account()).id, requestId: randomUUID() };
  const input = {
    leaseId: rental.id,
    periodStart: first,
    periodEnd: last,
    dueDate: last,
    amountMinor: 1500000n,
  };
  const overlapping = await prisma.lease.create({
    data: {
      ...contract,
      reference: randomUUID(),
      tenantId: tenant.id,
      unitId: unit.id,
      status: 'DRAFT',
    },
  });
  const activation = await Promise.allSettled([
    activate(overlapping.id, actor),
    postRent(input, actor),
  ]);
  expect(activation[0]?.status).toBe('rejected');
  expect(activation[1]?.status).toBe('fulfilled');
  const next = new Date(last);
  next.setUTCDate(next.getUTCDate() + 1);
  const transition = await Promise.allSettled([
    endLease(rental.id, 'TERMINATED', actor, 'Concurrent termination'),
    renew(
      rental.id,
      {
        ...contract,
        startDate: next,
        signedDate: next,
        moveInDate: next,
        tenantId: tenant.id,
        unitId: unit.id,
        monthlyRent: 15000,
        depositAmount: 0,
      },
      actor,
    ),
    postRent(input, actor),
  ]);
  expect(transition[0]?.status).toBe('fulfilled');
  expect(transition[2]?.status).toBe('rejected');
  const duplicate = await prisma.lease.create({
    data: {
      ...contract,
      reference: randomUUID(),
      tenantId: tenant.id,
      unitId: unit.id,
      status: 'TERMINATED',
      actualEndDate: new Date(last),
      activatedAt: new Date(),
    },
  });
  await expect(
    postRent({ ...input, leaseId: duplicate.id }, actor),
  ).rejects.toThrow(/overlap/);
  const { id: _id, ...original } = await prisma.rentCharge.findFirstOrThrow({
    where: { leaseId: rental.id },
  });
  await expect(
    prisma.rentCharge.create({
      data: {
        ...original,
        leaseId: duplicate.id,
        reference: randomUUID(),
        billingSnapshot: Prisma.JsonNull,
      },
    }),
  ).rejects.toThrow(/rent_charge_unit_overlap/);
  expect(
    await prisma.rentCharge.count({ where: { lease: { unitId: unit.id } } }),
  ).toBe(1);
}, 20000);

it('resumes a bounded bulk run and reconciles all generated items', async () => {
  const rows = await Promise.all(Array.from({ length: 11 }, () => fixture()));
  const actor = { id: (await account()).id, requestId: randomUUID() };
  const selection = { month, leaseIds: rows.map(({ rental }) => rental.id) };
  const preview = await previewBilling(selection);
  const run = await createBillingRun(
    selection,
    actor,
    randomUUID(),
    preview.fingerprint,
  );
  expect(await advanceBillingRun(run.id, actor)).toMatchObject({
    status: 'RUNNING',
    counts: { GENERATED: 10, PENDING: 1 },
    total: '150000.00',
  });
  expect(await advanceBillingRun(run.id, actor, true)).toMatchObject({
    status: 'COMPLETED',
    counts: { GENERATED: 11 },
    total: '165000.00',
  });
}, 20000);

it('posts with a system audit identity and protects competing manual and scheduled runs', async () => {
  const { rental } = await fixture();
  const actor = { id: (await account()).id, requestId: randomUUID() };
  const system = { id: null, requestId: randomUUID() };
  const selection = { month, leaseIds: [rental.id] };
  const preview = await previewBilling(selection);
  const manualRun = await createBillingRun(
    selection,
    actor,
    randomUUID(),
    preview.fingerprint,
  );
  const scheduledRun = await createBillingRun(
    selection,
    system,
    randomUUID(),
    null,
  );
  await advanceBillingRun(scheduledRun.id, system);
  await Promise.all([
    advanceBillingRun(manualRun.id, actor),
    advanceBillingRun(scheduledRun.id, system),
  ]);
  const charges = await prisma.rentCharge.findMany({
    where: { leaseId: rental.id },
  });
  expect(charges).toHaveLength(1);
  expect(charges[0]).toMatchObject({
    actorId: null,
    systemActor: 'rent-billing',
  });
  expect(
    await prisma.rentAttributionSnapshot.findUnique({
      where: { rentChargeId: charges[0]!.id },
    }),
  ).toMatchObject({
    unitId: rental.unitId,
    propertyId: (
      await prisma.unit.findUniqueOrThrow({ where: { id: rental.unitId } })
    ).propertyId,
  });
  expect(
    await prisma.auditLog.findFirst({ where: { entityId: charges[0]!.id } }),
  ).toMatchObject({ actorType: 'SYSTEM', userId: null });
  const second = { month, leaseIds: [(await fixture()).rental.id] };
  const secondPreview = await previewBilling(second);
  const manual = await createBillingRun(
    second,
    actor,
    randomUUID(),
    secondPreview.fingerprint,
  );
  const scheduled = await createBillingRun(second, system, randomUUID(), null);
  await Promise.all([
    advanceBillingRun(manual.id, actor),
    advanceBillingRun(scheduled.id, system),
  ]);
  expect(
    await prisma.rentCharge.count({ where: { leaseId: second.leaseIds[0]! } }),
  ).toBe(1);
  vi.stubEnv('RENT_BILLING_SCHEDULER_ENABLED', 'true');
  vi.stubEnv('CRON_SECRET', 'billing-test-secret');
  try {
    await request(createApp())
      .get('/api/internal/rent-billing/tick')
      .set('Authorization', 'Bearer wrong')
      .expect(401);
  } finally {
    vi.unstubAllEnvs();
  }
}, 20000);
