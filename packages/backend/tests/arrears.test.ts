import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import {
  adjust,
  allocate,
  capturePayment,
  confirmPayment,
  postPenalty,
  postRent,
  reverseAllocation,
  reversePayment,
} from '../src/modules/finance/finance-posting';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
const app = createApp();
const base = '/api/finance/arrears';
const today = () => nairobiDate();
const daysAgo = (days: number) =>
  new Date(Date.parse(today()) - days * 86400000).toISOString().slice(0, 10);
const get = (
  path: string,
  user: string,
  query?: Record<string, string | number>,
) =>
  request(app)
    .get(path)
    .set('x-test-user', user)
    .query(query ?? {});

async function user(name = 'ADMIN') {
  await prisma.role.createMany({ data: [{ name }], skipDuplicates: true });
  const role = await prisma.role.findUniqueOrThrow({ where: { name } });
  return prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      supabaseId: randomUUID(),
      userRoles: { create: { roleId: role.id } },
    },
  });
}
async function setup() {
  const [admin, portal, outsider] = await Promise.all([
    user(),
    user('TENANT'),
    user('TENANT'),
  ]);
  const actor = { id: admin.id, requestId: randomUUID() };
  const tenant = await prisma.tenant.create({
    data: {
      reference: randomUUID(),
      firstName: '=Unexpected',
      lastName: 'Fixture',
      phoneNumber: '+254700000000',
      userId: portal.id,
    },
  });
  async function contract(
    status: 'ACTIVE' | 'TERMINATED' | 'EXPIRED' = 'ACTIVE',
  ) {
    const reference = randomUUID();
    const property = await prisma.property.create({
      data: { reference, name: 'Property ' + reference },
    });
    const unit = await prisma.unit.create({
      data: {
        propertyId: property.id,
        reference,
        unitType: 'ONE_BEDROOM',
        monthlyRent: '15000',
      },
    });
    const lease = await prisma.lease.create({
      data: {
        reference,
        tenantId: tenant.id,
        unitId: unit.id,
        status,
        leaseType: 'PERIODIC',
        startDate: new Date('2023-01-01'),
        activatedAt: new Date(),
        ...(status !== 'ACTIVE'
          ? { actualEndDate: new Date('2024-12-31') }
          : {}),
        monthlyRent: '15000',
        depositAmount: '0',
        rentDueDay: 1,
      },
    });
    const rent = (
      month: number,
      days: number,
      amountMinor = 1500000n,
      dueDate = daysAgo(days),
    ) => {
      const period = `2024-${String(month).padStart(2, '0')}`;
      return postRent(
        {
          leaseId: lease.id,
          amountMinor,
          dueDate,
          periodStart: period + '-01',
          periodEnd: period + '-28',
        },
        actor,
      );
    };
    return { rent, lease, property, unit };
  }
  const receipt = async (amountMinor: bigint, confirmed = true) => {
    const capture = await capturePayment(
      {
        method: 'CASH',
        amountMinor,
        transactionAt: new Date(Date.now() - 86400000),
      },
      actor,
    );
    return confirmed ? confirmPayment(capture.id, actor) : capture;
  };
  return {
    admin: admin.id,
    portal: portal.id,
    outsider: outsider.id,
    actor,
    tenant,
    contract,
    receipt,
  };
}

it('ages by Nairobi calendar days at every boundary and groups each charge once across properties', async () => {
  const { admin, tenant, contract } = await setup();
  const one = await contract('TERMINATED');
  const two = await contract('EXPIRED');
  for (const [index, days] of [0, 1, 30, 31, 60, 61, 90, 91].entries())
    await (index < 4 ? one : two).rent(index + 1, days, 100n);
  await one.rent(9, -1, 100n);
  const leap = await two.rent(10, 0, 100n, '2024-02-29');
  const filter = { tenantId: tenant.id };
  const summary = (await get(base + '/summary', admin, filter).expect(200))
    .body;
  expect(summary).toMatchObject({
    validOutstanding: '10.00',
    validOverdue: '8.00',
    notYetDue: '2.00',
    rawOutstanding: '10.00',
    excludedOutstanding: '0.00',
    tenantsInArrears: 1,
    leasesInArrears: 2,
    unallocated: null,
    ageing: {
      NOT_YET_DUE: '2.00',
      DAYS_1_30: '2.00',
      DAYS_31_60: '2.00',
      DAYS_61_90: '2.00',
      DAYS_91_PLUS: '2.00',
    },
  });
  const grouped = (
    await get(base + '/groups', admin, { ...filter, by: 'property' }).expect(
      200,
    )
  ).body;
  expect(grouped.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        groupId: one.property.id,
        validOutstanding: '5.00',
      }),
      expect.objectContaining({
        groupId: two.property.id,
        validOutstanding: '5.00',
      }),
    ]),
  );
  const rows = (
    await get(base, admin, { ...filter, bucket: 'DAYS_91_PLUS' }).expect(200)
  ).body;
  expect(rows.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: leap.id,
        dueDate: '2024-02-29',
        daysOverdue:
          (Date.parse(today()) - Date.parse('2024-02-29')) / 86400000,
      }),
    ]),
  );
  expect(rows.total).toBe(2);
}, 20000);

it('preserves dual cutoffs and ages only remaining principal after allocations and corrections', async () => {
  const { admin, actor, tenant, contract, receipt, portal, outsider } =
    await setup();
  const { rent, lease } = await contract();
  const charge = await rent(1, 45);
  const payment = await receipt(1000000n);
  const target = { rentChargeId: charge.id };
  const firstCutoff = new Date().toISOString();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const allocation = await allocate(payment.id, target, 1000000n, actor);
  const query = { tenantId: tenant.id };
  const historical = (
    await get(base + '/summary', admin, {
      ...query,
      recordedThrough: firstCutoff,
    }).expect(200)
  ).body;
  expect(historical).toMatchObject({
    mode: 'AS_KNOWN_AT_TIME',
    validOverdue: '15000.00',
  });
  const partial = (await get(base + '/summary', admin, query).expect(200)).body;
  expect(partial).toMatchObject({
    validOverdue: '5000.00',
    allocatedRent: '10000.00',
    ageing: { DAYS_31_60: '5000.00' },
  });
  const past = (
    await get(base + '/summary', admin, {
      ...query,
      businessDate: daysAgo(1),
      recordedThrough: new Date().toISOString(),
      mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
    }).expect(200)
  ).body;
  expect(past).toMatchObject({
    mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
    rawOutstanding: '0.00',
  });
  await get(base + '/summary', admin, {
    businessDate: daysAgo(1),
    recordedThrough: new Date().toISOString(),
  }).expect(400);
  await get(base + '/summary', admin, { businessDate: daysAgo(-1) }).expect(
    400,
  );
  await adjust(
    target,
    { direction: 'DEBIT', amountMinor: 10000n, reason: 'Verified debit' },
    actor,
  );
  await adjust(
    target,
    { direction: 'CREDIT', amountMinor: 5000n, reason: 'Verified credit' },
    actor,
  );
  await postPenalty(
    {
      rentChargeId: charge.id,
      amountMinor: 30n,
      principalMinor: 1000n,
      rate: '0.03',
      policyVersion: 'fixture',
    },
    actor,
  );
  await receipt(12345n, false);
  await reverseAllocation(allocation.id, 'Test correction', actor);
  await reversePayment(payment.id, 'Test counter-entry', actor);
  const self = (
    await get('/api/tenants/me/financial-summary', portal).expect(200)
  ).body;
  expect(self).toMatchObject({
    validOverdue: '15050.00',
    penaltyOutstanding: '0.30',
    allocatedRent: '0.00',
    unallocated: null,
  });
  await get(
    '/api/tenants/' + tenant.id + '/financial-summary',
    outsider,
  ).expect(404);
  const existing = (
    await get('/api/leases/' + lease.id + '/financial-summary', portal).expect(
      200,
    )
  ).body;
  expect(existing.balances).toMatchObject({
    overdueRent: '15050.00',
    rentOutstanding: '15050.00',
  });
  const report = (
    await get(
      '/api/leases/' + lease.id + '/financial-summary/arrears',
      portal,
    ).expect(200)
  ).body;
  expect(report.validOverdue).toBe('15050.00');
}, 20000);

it('keeps signed exceptions reconcilable and exports only authorised rows', async () => {
  const { admin, actor, portal, tenant, contract, receipt } = await setup();
  const one = await contract();
  const broken = await one.rent(1, 45, 1000n);
  await one.rent(2, 1, 2000n);
  await prisma.financialAdjustment.create({
    data: {
      reference: 'LEGACY-' + randomUUID(),
      actorId: admin,
      rentChargeId: broken.id,
      direction: 'CREDIT',
      amountMinor: 1100n,
      effectiveDate: new Date(today()),
      reason: 'Synthetic legacy exception',
    },
  });
  const payment = await receipt(12345n);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`ALTER TABLE rent_charges DISABLE TRIGGER rent_charge_validate_unit`;
    await tx.rentCharge.create({
      data: {
        reference: 'RCH-1999-' + String(Date.now()),
        actorId: admin,
        leaseId: one.lease.id,
        status: 'POSTED',
        amountMinor: 500n,
        effectiveDate: new Date(today()),
        postedAt: new Date(),
        dueDate: new Date(daysAgo(0)),
        periodStart: new Date('2024-05-01'),
        periodEnd: new Date('2024-05-28'),
      },
    });
    await tx.$executeRaw`ALTER TABLE rent_charges ENABLE TRIGGER rent_charge_validate_unit`;
  });
  const filter = { propertyId: one.property.id };
  const summary = (await get(base + '/summary', admin, filter).expect(200))
    .body;
  expect(summary).toMatchObject({
    rawOutstanding: '24.00',
    validOutstanding: '25.00',
    validOverdue: '20.00',
    excludedCount: 1,
    excludedOutstanding: '-1.00',
    leaseUnitFallbackCount: 1,
    unallocated: null,
  });
  const old = (
    await get('/api/finance/summary', admin, { leaseId: one.lease.id }).expect(
      200,
    )
  ).body;
  expect(old.balances).toMatchObject({
    rentOutstanding: '24.00',
    overdueRent: '19.00',
  });
  const issues = (await get(base + '/integrity', admin, filter).expect(200))
    .body;
  expect(issues.rows).toEqual([
    expect.objectContaining({
      id: broken.id,
      signedAmount: '-1.00',
      issues: expect.arrayContaining(['NEGATIVE_OUTSTANDING']),
    }),
  ]);
  const org = (await get(base + '/summary', admin).expect(200)).body;
  expect(typeof org.unallocated).toBe('string');
  const exportResponse = await get(base + '/export', admin, filter)
    .expect(200)
    .expect('Content-Type', /text\/csv/);
  expect(exportResponse.text).toContain("'=Unexpected Fixture");
  expect(exportResponse.text).toContain('"-1.00"');
  expect(exportResponse.text).toContain('AS_KNOWN_AT_TIME');
  expect(exportResponse.text).not.toContain(payment.id);
  expect(
    await prisma.auditLog.count({
      where: { action: 'ARREARS_EXPORTED', userId: admin },
    }),
  ).toBe(1);
  await get(base + '/export', portal).expect(403);
  for (const role of ['PROPERTY_MANAGER', 'LANDLORD'])
    await get(base + '/summary', (await user(role)).id).expect(403);
  expect(
    (
      await get(
        '/api/tenants/' + tenant.id + '/financial-summary',
        portal,
      ).expect(200)
    ).body.unallocated,
  ).toBeNull();
}, 20000);

it('retains three late-settled months after current arrears clear', async () => {
  const { admin, actor, portal, outsider, tenant, contract, receipt } =
    await setup();
  const one = await contract();
  const two = await contract();
  const charges = [];
  const businessDate = today();
  const payment = await receipt(30000n);
  for (let month = 1; month <= 3; month += 1) {
    const start = new Date(businessDate);
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - month);
    const period = start.toISOString().slice(0, 7);
    const charge = await postRent(
      {
        leaseId: month === 1 ? one.lease.id : two.lease.id,
        amountMinor: 10000n,
        periodStart: period + '-01',
        periodEnd: period + '-28',
        dueDate: daysAgo(month === 1 ? 15 : month === 2 ? 45 : 75),
      },
      actor,
    );
    charges.push(charge);
    await allocate(payment.id, { rentChargeId: charge.id }, 10000n, actor);
  }
  const performance = await get(
    '/api/tenants/me/payment-performance',
    portal,
  ).expect(200);
  expect(performance.body).toMatchObject({
    lateMonths: 3,
    settledMonths: 3,
    repeatedLateSettlement: true,
    total: 3,
  });
  expect(performance.body.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        fullySettledOn: businessDate,
        outstanding: '0.00',
        evidenceStatus: 'VERIFIED',
      }),
    ]),
  );
  expect(performance.body.rows[0].earliestExternalTransactionAt).not.toBeNull();
  const watchlist = await get(base + '/watchlist', admin, {
    tenantId: tenant.id,
  }).expect(200);
  expect(watchlist.body.rows).toEqual([
    expect.objectContaining({
      standing: 'GOOD_STANDING',
      validOverdue: '0.00',
      lateMonths: 3,
      repeatedLateSettlement: true,
    }),
  ]);
  for (const filter of [
    { propertyId: one.property.id },
    { unitId: two.unit.id },
    { leaseId: one.lease.id },
    { search: charges[0]!.reference },
    { bucket: 'DAYS_1_30' },
  ]) {
    const filtered = await get(base + '/watchlist', admin, {
      tenantId: tenant.id,
      businessDate,
      recordedThrough: watchlist.body.recordedThrough,
      repeated: 'true',
      ...filter,
    }).expect(200);
    expect(filtered.body.rows).toEqual([
      expect.objectContaining({
        tenantId: tenant.id,
        lateMonths: 3,
        settledMonths: 3,
        repeatedLateSettlement: true,
      }),
    ]);
    expect(filtered.body.rows[0].chargeCount).toBeLessThan(3);
  }
  await get(
    '/api/tenants/' + tenant.id + '/payment-performance',
    outsider,
  ).expect(404);
  await get(base + '/watchlist', portal).expect(403);
  for (const role of ['PROPERTY_MANAGER', 'LANDLORD']) {
    await get(
      '/api/tenants/' + tenant.id + '/payment-performance',
      (await user(role)).id,
    ).expect(403);
  }
}, 20000);

it('versions thresholds and documents disputes without changing rent or receipt amounts', async () => {
  const { admin, portal, tenant, contract } = await setup();
  const { rent } = await contract();
  const charge = await rent(1, 45, 1000n);
  const policy = await request(app)
    .post('/api/finance/payment-performance/policies')
    .set('x-test-user', admin)
    .send({ windowMonths: 12, lateThreshold: 4 })
    .expect(201);
  await request(app)
    .post('/api/finance/payment-performance/reviews/' + charge.id)
    .set('x-test-user', admin)
    .send({ status: 'UNDER_REVIEW', note: 'Check contractual due date' })
    .expect(201);
  const view = await get(
    '/api/tenants/' + tenant.id + '/payment-performance',
    portal,
  ).expect(200);
  expect(view.body).toMatchObject({
    policyVersion: policy.body.id,
    completedMonthsWindow: 12,
    lateThreshold: 4,
    disputeStatus: 'UNDER_REVIEW',
  });
  expect(view.body.rows).toEqual([
    expect.objectContaining({
      evidenceStatus: 'UNDER_REVIEW',
      disputeStatus: 'UNDER_REVIEW',
      outstanding: '10.00',
    }),
  ]);
  expect(JSON.stringify(view.body)).not.toContain('Check contractual due date');
  await get(
    '/api/finance/payment-performance/reviews/' + charge.id,
    portal,
  ).expect(403);
  expect(
    await prisma.rentCharge.findUnique({ where: { id: charge.id } }),
  ).toMatchObject({ amountMinor: 1000n, dueDate: charge.dueDate });
  const csv = await get(base + '/export', admin, {
    tenantId: tenant.id,
    kind: 'watchlist',
    disputeStatus: 'UNDER_REVIEW',
  }).expect(200);
  expect(csv.text).toContain('"tenantReference"');
  expect(csv.text).toContain('"lateMonths"');
  expect(csv.text).toContain('"disputeStatus"');
  expect(csv.text).toContain('"UNDER_REVIEW"');

  const underReview = await get(base + '/watchlist', admin, {
    tenantId: tenant.id,
    disputeStatus: 'UNDER_REVIEW',
  }).expect(200);
  expect(underReview.body.rows).toEqual([
    expect.objectContaining({
      disputeStatus: 'UNDER_REVIEW',
      standing: 'PERSISTENT_ARREARS',
      validOverdue: '10.00',
    }),
  ]);
  await request(app)
    .post('/api/finance/payment-performance/reviews/' + charge.id)
    .set('x-test-user', admin)
    .send({ status: 'RESOLVED', note: 'Contractual due date verified' })
    .expect(201);

  const resolved = await get(base + '/watchlist', admin, {
    tenantId: tenant.id,
    disputeStatus: 'RESOLVED',
  }).expect(200);
  expect(resolved.body.rows).toEqual([
    expect.objectContaining({
      disputeStatus: 'RESOLVED',
      standing: 'PERSISTENT_ARREARS',
      validOverdue: '10.00',
    }),
  ]);
  const historical = await get('/api/tenants/me/payment-performance', portal, {
    businessDate: view.body.businessDate,
    recordedThrough: view.body.recordedThrough,
  }).expect(200);
  expect(historical.body.disputeStatus).toBe('UNDER_REVIEW');
  expect(
    await prisma.paymentPerformanceReview.count({
      where: { rentChargeId: charge.id },
    }),
  ).toBe(2);
}, 20000);

it('keeps dashboard valid overdue identical to arrears at the same scope and cutoff', async () => {
  const { admin, contract, receipt } = await setup();
  const own = await contract();
  const other = await contract();
  const overlap = await own.rent(1, 10, 2000n);
  const overallocated = await own.rent(2, 10, 1000n);
  const reversal = await own.rent(3, 10, 3000n);
  await own.rent(4, 10, 5000n);
  const payment = await receipt(10000n);
  const common = { actorId: admin, effectiveDate: new Date(today()) };
  const legacyCharge = {
    ...common,
    leaseId: own.lease.id,
    amountMinor: 1000n,
    status: 'POSTED' as const,
    postedAt: new Date(),
    dueDate: new Date(daysAgo(10)),
  };
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`ALTER TABLE rent_charges DISABLE TRIGGER rent_charge_validate_unit`;
    await tx.rentCharge.create({
      data: {
        ...legacyCharge,
        reference: 'LEGACY-' + randomUUID(),
        periodStart: new Date(overlap.periodStart.getTime() + 86400000),
        periodEnd: overlap.periodEnd,
      },
    });
    await tx.rentCharge.create({
      data: {
        ...legacyCharge,
        reference: 'RCH-1999-' + String(Date.now()),
        periodStart: new Date('2024-05-01'),
        periodEnd: new Date('2024-05-28'),
        billedUnitId: other.unit.id,
      },
    });
    await tx.rentCharge.create({
      data: {
        ...legacyCharge,
        reference: 'RCH-1998-' + String(Date.now()),
        periodStart: new Date('2024-06-01'),
        periodEnd: new Date('2024-06-28'),
        billedUnitId: randomUUID(),
      },
    });
    await tx.$executeRaw`ALTER TABLE rent_charges ENABLE TRIGGER rent_charge_validate_unit`;
  });
  await prisma.paymentAllocation.create({
    data: {
      ...common,
      reference: randomUUID(),
      paymentId: payment.id,
      rentChargeId: overallocated.id,
      allocatedAmountMinor: 1100n,
    },
  });
  const allocation = await prisma.paymentAllocation.create({
    data: {
      ...common,
      reference: randomUUID(),
      paymentId: payment.id,
      rentChargeId: reversal.id,
      allocatedAmountMinor: 200n,
    },
  });
  const partialReversal = await prisma.reversal.create({
    data: {
      ...common,
      reference: randomUUID(),
      kind: 'ALLOCATION',
      amountMinor: 100n,
      allocationId: allocation.id,
      reason: 'Legacy partial reversal fixture',
    },
  });
  // Include the committed reversal even when PostgreSQL rounds up to the next millisecond.
  const recordedThrough = partialReversal.recordedAt.toISOString();
  const mode = 'RESTATED_AS_OF_RECORDED_THROUGH';
  for (const scope of [
    { propertyId: own.property.id },
    { unitId: own.unit.id },
    { propertyId: other.property.id },
  ]) {
    const summary = (
      await get(base + '/summary', admin, {
        ...scope,
        mode,
        recordedThrough,
        businessDate: today(),
      }).expect(200)
    ).body;
    const dashboard = (
      await get('/v1/api/finance/dashboard', admin, {
        ...scope,
        mode,
        recordedThrough,
        endDate: today(),
      }).expect(200)
    ).body.amounts;
    expect(dashboard).toMatchObject({
      validOverdueRent: summary.validOverdue,
      outstandingRent: summary.rawOutstanding,
      excludedRentOutstanding: summary.excludedOutstanding,
      excludedOverdueRent: summary.excludedOutstanding,
    });
    expect(summary.validOverdue).toBe(
      'propertyId' in scope && scope.propertyId === other.property.id
        ? '0.00'
        : '50.00',
    );
  }
  const issues = (
    await get(base + '/integrity', admin, {
      mode,
      recordedThrough,
      businessDate: today(),
    }).expect(200)
  ).body.rows;
  expect(issues.flatMap((row: { issues: string[] }) => row.issues)).toEqual(
    expect.arrayContaining([
      'UNEXPECTED_REFERENCE',
      'OVERLAPPING_RENT',
      'BILLED_UNIT_MISMATCH',
      'INCONSISTENT_REVERSAL',
      'OVER_ALLOCATED_OBLIGATION',
      'INVALID_ATTRIBUTION',
      'NEGATIVE_OUTSTANDING',
    ]),
  );
}, 30000);
