import { parse } from 'csv-parse/sync';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import { financeSummary } from '../src/modules/finance/finance-read';
import {
  adjust,
  adjustInTransaction,
  allocate,
  capturePayment,
  confirmPayment,
  correctCapture,
  postPenalty,
  postRent,
  postLockedRent,
  lockRentLease,
  transact,
  rejectPayment,
  reverseAllocation,
  reversePayment,
} from '../src/modules/finance/finance-posting';
import { moneyString, parseMoney } from '../src/modules/finance/money';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

async function user(name: string) {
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

async function lease(userId: string) {
  const reference = randomUUID();
  const property = await prisma.property.create({
    data: { name: reference, reference },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference,
      unitType: 'ONE_BEDROOM',
      monthlyRent: '50.00',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      reference,
      firstName: 'Finance',
      lastName: 'Test',
      phoneNumber: '+254700000000',
      userId,
    },
  });
  return prisma.lease.create({
    data: {
      reference,
      unitId: unit.id,
      tenantId: tenant.id,
      status: 'ACTIVE',
      leaseType: 'PERIODIC',
      activatedAt: new Date(),
      startDate: new Date('2024-01-01'),
      monthlyRent: '50',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
}

const day = () => nairobiDate();
const cutoff = (recordedThrough = new Date()) => ({
  businessDate: day(),
  recordedThrough,
});
const charge = (leaseId: string, amountMinor: bigint, month: string) => ({
  leaseId,
  amountMinor,
  periodStart: `2024-${month}-01`,
  periodEnd: `2024-${month}-28`,
  dueDate: `2024-${month}-01`,
});

it('parses decimal money exactly and rejects invalid or oversized entries', () => {
  expect(parseMoney('999999999999.99')).toBe(99999999999999n);
  expect(moneyString(-105n)).toBe('-1.05');
  for (const amount of ['0.00', '0.001', '1000000000000.00', '1e3', '-1.00']) {
    expect(() => parseMoney(amount)).toThrow();
  }
});

it('keeps references unique, aggregate precision exact and financial rows append-only', async () => {
  const actor = { id: (await user('ADMIN')).id, requestId: randomUUID() };
  const rental = await lease((await user('TENANT')).id);
  const maximum = 99999999999999n;
  const rows = await Promise.all(
    ['01', '02', '03'].map((month) =>
      postRent(charge(rental.id, maximum, month), actor),
    ),
  );
  expect(new Set(rows.map((row) => row.reference)).size).toBe(3);
  const result = await financeSummary({ leaseId: rental.id }, cutoff());
  expect(result.balances['postedRent']).toBe('2999999999999.97');
  expect(result.balances['overdueRent']).toBe('2999999999999.97');
  expect(
    await prisma.auditLog.count({
      where: { entityId: rows[0]!.id, action: 'RENT_CHARGE_POSTED' },
    }),
  ).toBe(1);
  await expect(
    prisma.rentCharge.delete({ where: { id: rows[0]!.id } }),
  ).rejects.toThrow();
  const { id: _id, ...original } = rows[0]!;
  await expect(
    prisma.rentCharge.create({
      data: { ...original, reference: randomUUID(), currency: 'USD' },
    }),
  ).rejects.toThrow(/money_check/);
  await expect(postRent(charge(rental.id, 100n, '01'), actor)).rejects.toThrow(
    /overlap/i,
  );
  const audit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await expect(
      postRent(charge(rental.id, 100n, '04'), actor),
    ).rejects.toThrow('Audit unavailable');
    expect(
      await prisma.rentCharge.count({ where: { leaseId: rental.id } }),
    ).toBe(3);
  } finally {
    audit.mockRestore();
  }
});

it('serializes allocation and exposes original recognition at historical cutoffs', async () => {
  const initialTotals = (await financeSummary({}, cutoff())).balances;
  const admin = await user('ADMIN');
  const portal = await user('TENANT');
  const outsider = await user('TENANT');
  const manager = await user('PROPERTY_MANAGER');
  const landlord = await user('LANDLORD');
  const actor = { id: admin.id, requestId: randomUUID() };
  const rental = await lease(portal.id);
  const secondRental = await lease(outsider.id);
  const rent = await postRent(charge(rental.id, 10000n, '01'), actor);
  const secondRent = await postRent(
    charge(secondRental.id, 10000n, '01'),
    actor,
  );
  const target = { rentChargeId: rent.id };
  const input = {
    method: 'MPESA' as const,
    code: randomUUID().replaceAll('-', ''),
    amountMinor: 10000n,
    transactionAt: new Date(Date.now() - 86400000),
    payerPhone: 'PRIVATE-PHONE',
  };
  const [captured, replay] = await Promise.all([
    capturePayment(input, actor, 'replay'),
    capturePayment(input, actor, 'replay'),
  ]);
  expect(replay.id).toBe(captured.id);
  expect((await capturePayment(input, actor, 'replay')).id).toBe(captured.id);
  await expect(
    capturePayment({ ...input, amountMinor: 11000n }, actor, 'replay'),
  ).rejects.toThrow();
  await expect(
    capturePayment({ ...input, code: input.code.toUpperCase() }, actor),
  ).rejects.toThrow();
  await expect(allocate(captured.id, target, 100n, actor)).rejects.toThrow();
  await expect(confirmPayment(captured.id, actor)).rejects.toThrow(
    /different administrator/,
  );
  await confirmPayment(captured.id, { ...actor, id: (await user('ADMIN')).id });
  const attempts = await Promise.allSettled([
    allocate(captured.id, target, 6000n, actor),
    allocate(captured.id, target, 6000n, actor),
  ]);
  const allocations = attempts.flatMap((attempt) =>
    attempt.status === 'fulfilled' ? [attempt.value] : [],
  );
  expect(allocations).toHaveLength(1);
  await allocate(captured.id, { rentChargeId: secondRent.id }, 3000n, actor);
  await expect(allocate(captured.id, target, 2000n, actor)).rejects.toThrow();
  await adjust(
    target,
    { direction: 'DEBIT', amountMinor: 1000n, reason: 'Increase' },
    actor,
  );
  await adjust(
    target,
    { direction: 'CREDIT', amountMinor: 2000n, reason: 'Decrease' },
    actor,
  );
  expect(
    (await financeSummary({ leaseId: rental.id }, cutoff())).balances
      .totalOutstanding,
  ).toBe('30.00');

  const app = createApp();
  const get = (path: string, id: string) =>
    request(app).get(`/api${path}`).set('x-test-user', id);
  const tenantPayment = await get(
    `/finance/payments/${captured.id}`,
    portal.id,
  ).expect(200);
  expect(tenantPayment.body).toMatchObject({
    amount: '60.00',
    allocated: '60.00',
  });
  expect(tenantPayment.body.unallocated).toBeUndefined();
  expect(tenantPayment.body.originalAmount).toBeUndefined();
  expect(tenantPayment.body.netRecognisedAmount).toBeUndefined();
  expect(JSON.stringify(tenantPayment.body)).not.toContain('PRIVATE-PHONE');
  await get(`/leases/${rental.id}/financial-summary`, outsider.id).expect(404);
  await get(`/finance/rent-charges/${rent.id}`, outsider.id).expect(404);
  await get('/finance/ledger', manager.id).expect(403);
  await get('/finance/summary', landlord.id).expect(403);
  const preview = await get(
    `/leases/${rental.id}/financial-summary`,
    portal.id,
  ).expect(200);
  expect(preview.body.balances).toMatchObject({
    totalOutstanding: '30.00',
    netPayments: null,
    unallocated: null,
  });
  const before = cutoff();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await reverseAllocation(allocations[0]!.id, 'Allocation correction', actor);
  const replacement = await correctCapture(
    captured.id,
    { ...input, amountMinor: 1500n },
    'Wrong amount',
    actor,
  );
  expect(replacement.externalTransactionId).toBe(
    captured.externalTransactionId,
  );
  expect(replacement.replacesPaymentId).toBe(captured.id);
  expect(replacement.status).toBe('CONFIRMED');
  expect(
    (await financeSummary({ leaseId: rental.id }, before)).balances
      .totalOutstanding,
  ).toBe('30.00');
  expect(
    (await financeSummary({ leaseId: rental.id }, cutoff())).balances
      .totalOutstanding,
  ).toBe('90.00');
  expect(
    (await financeSummary({ leaseId: secondRental.id }, cutoff())).balances
      .totalOutstanding,
  ).toBe('100.00');
  const historic = await get(
    `/finance/payments/${captured.id}?recordedThrough=${encodeURIComponent(before.recordedThrough.toISOString())}`,
    admin.id,
  ).expect(200);
  expect(historic.body).toMatchObject({
    amount: '100.00',
    originalAmount: '100.00',
    netRecognisedAmount: '100.00',
    unallocated: '10.00',
    status: 'CONFIRMED',
  });
  const original = await get(
    `/finance/payments/${captured.id}`,
    admin.id,
  ).expect(200);
  expect(original.body).toMatchObject({
    status: 'REVERSED',
    amount: '0.00',
    originalAmount: '100.00',
    netRecognisedAmount: '0.00',
    allocated: '0.00',
    unallocated: '0.00',
  });
  const recognised = await get(
    `/finance/payments?search=${replacement.reference}`,
    admin.id,
  ).expect(200);
  expect(recognised.body.rows).toEqual([
    expect.objectContaining({
      status: 'CONFIRMED',
      originalAmount: '15.00',
      netRecognisedAmount: '15.00',
      unallocated: '15.00',
    }),
  ]);
  const knownReplacement = cutoff();
  expect(
    (await financeSummary({}, knownReplacement)).balances.netPayments,
  ).toBe(
    moneyString(BigInt(initialTotals.netPayments!.replace('.', '')) + 1500n),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  await reversePayment(replacement.id, 'Provider returned payment', actor, {
    kind: 'EXTERNAL_REVERSAL',
    evidenceCode: randomUUID().replaceAll('-', ''),
  });
  const reversed = await get(
    `/finance/payments/${replacement.id}`,
    admin.id,
  ).expect(200);
  expect(reversed.body).toMatchObject({
    originalAmount: '15.00',
    netRecognisedAmount: '0.00',
    amount: '0.00',
    status: 'REVERSED',
  });
  const current = (await financeSummary({}, cutoff())).balances;
  expect(current.netPayments).toBe(initialTotals.netPayments);
  expect(current.unallocated).toBe(initialTotals.unallocated);
  expect(
    (await financeSummary({}, knownReplacement)).balances.netPayments,
  ).toBe(
    moneyString(BigInt(initialTotals.netPayments!.replace('.', '')) + 1500n),
  );
  await expect(capturePayment(input, actor)).rejects.toThrow();
  expect(
    await prisma.payment.count({
      where: { externalTransactionId: captured.externalTransactionId },
    }),
  ).toBe(2);
}, 20000);

it('quarantines wrong codes and keeps pending and unallocated funds out of tenant views', async () => {
  const admin = await user('ADMIN');
  const portal = await user('TENANT');
  const actor = { id: admin.id, requestId: randomUUID() };
  const app = createApp();
  const get = (id: string, userId: string) =>
    request(app).get(`/api/finance/payments/${id}`).set('x-test-user', userId);
  const input = {
    method: 'MPESA' as const,
    code: randomUUID().replaceAll('-', ''),
    amountMinor: 1500n,
    transactionAt: new Date(Date.now() - 3600000),
  };
  const original = await capturePayment(input, actor);
  await get(original.id, admin.id).expect(404);
  await rejectPayment(original.id, 'Transcription error', actor);
  const replacement = await correctCapture(
    original.id,
    { ...input, code: randomUUID().replaceAll('-', '') },
    'Verified corrected code',
    actor,
  );
  expect(replacement.status).toBe('PENDING_CONFIRMATION');
  await expect(capturePayment(input, actor)).rejects.toThrow(
    /already recorded/,
  );
  expect(
    await prisma.externalPaymentTransaction.findUnique({
      where: { id: original.externalTransactionId! },
    }),
  ).toMatchObject({ quarantinedAt: expect.any(Date) });
  await confirmPayment(replacement.id, {
    ...actor,
    id: (await user('ADMIN')).id,
  });
  expect((await get(replacement.id, admin.id).expect(200)).body).toMatchObject({
    unallocated: '15.00',
  });
  await get(replacement.id, portal.id).expect(404);
  const rent = await postRent(
    charge((await lease(portal.id)).id, 1000n, '01'),
    actor,
  );
  const penalty = await postPenalty(
    {
      rentChargeId: rent.id,
      amountMinor: 30n,
      principalMinor: 1000n,
      rate: '0.03',
      policyVersion: 'example-v1',
    },
    actor,
  );
  const target = { penaltyEntryId: penalty.id };
  await expect(allocate(replacement.id, target, 31n, actor)).rejects.toThrow(
    /outstanding obligation/,
  );
  await allocate(replacement.id, target, 30n, actor);
  expect(
    (await financeSummary({ leaseId: rent.leaseId }, cutoff())).balances,
  ).toMatchObject({ postedPenalties: '0.30', penaltyOutstanding: '0.00' });
}, 20000);

it('reconciles signed internal statements and keeps receipts and private reports appropriately scoped', async () => {
  const admin = await user('ADMIN');
  const manager = await user('PROPERTY_MANAGER');
  const landlord = await user('LANDLORD');
  const tenant = await user('TENANT');
  const actor = { id: admin.id, requestId: randomUUID() };
  const rental = await lease(tenant.id);
  const other = await lease((await user('TENANT')).id);
  const unit = await prisma.unit.findUniqueOrThrow({
    where: { id: rental.unitId },
  });
  await prisma.property.update({
    where: { id: unit.propertyId },
    data: { name: '=UNSAFE, "quoted"\nsecond line' },
  });
  const rent = await postRent(charge(rental.id, 1500000n, '01'), actor);
  const otherRent = await postRent(charge(other.id, 1500000n, '01'), actor);
  const penalty = await postPenalty(
    {
      rentChargeId: rent.id,
      amountMinor: 5000n,
      principalMinor: 1500000n,
      rate: '0.03',
      policyVersion: 'reporting-test',
    },
    actor,
  );
  const captured = await capturePayment(
    {
      method: 'MPESA',
      code: randomUUID().replaceAll('-', ''),
      amountMinor: 1000000n,
      transactionAt: new Date(Date.now() - 86400000),
    },
    actor,
  );
  await confirmPayment(captured.id, { ...actor, id: (await user('ADMIN')).id });
  const applied = await allocate(
    captured.id,
    { rentChargeId: rent.id },
    600000n,
    actor,
  );
  await allocate(captured.id, { rentChargeId: otherRent.id }, 200000n, actor);
  await allocate(captured.id, { penaltyEntryId: penalty.id }, 2500n, actor);
  const app = createApp();
  const endpoint = '/v1/api/finance/statements/properties/' + unit.propertyId;
  const get = (path: string, userId = admin.id) =>
    request(app).get(path).set('x-test-user', userId);
  const query = { startDate: day(), endDate: day() };
  const before = (
    await get(endpoint + '/lines')
      .query({ ...query, limit: 1 })
      .expect(200)
  ).body;
  expect(before.total).toBe(4);
  expect(before.rows).toHaveLength(1);
  expect(before.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'RENT',
        opening: '0.00',
        charges: '15000.00',
        netAllocations: '6000.00',
        closing: '9000.00',
      }),
      expect.objectContaining({
        kind: 'PENALTY',
        opening: '0.00',
        charges: '50.00',
        netAllocations: '25.00',
        closing: '25.00',
      }),
    ]),
  );
  await reverseAllocation(
    applied.id,
    'Return allocated rent to unapplied funds',
    actor,
  );
  const result = (
    await get(endpoint + '/lines')
      .query(query)
      .expect(200)
  ).body;
  expect(result.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'RENT',
        allocationReversals: '6000.00',
        netAllocations: '0.00',
        closing: '15000.00',
      }),
    ]),
  );
  expect(result.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: 'ALLOCATION_REVERSAL',
        impact: '6000.00',
      }),
    ]),
  );
  const dashboard = (
    await get('/v1/api/finance/dashboard')
      .query({ propertyId: unit.propertyId })
      .expect(200)
  ).body;
  expect(dashboard.amounts).toMatchObject({
    postedRent: '15000.00',
    netRentAllocations: '0.00',
  });
  expect(dashboard.amounts).not.toHaveProperty('unallocatedFunds');
  expect(dashboard.amounts).not.toHaveProperty('netConfirmedReceipts');
  await get(endpoint)
    .query({ ...query, mode: 'RESTATED_AS_OF_RECORDED_THROUGH' })
    .expect(400);
  const restated = (
    await get(endpoint)
      .query({
        ...query,
        mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
        recordedThrough: before.closing.recordedThrough,
      })
      .expect(200)
  ).body;
  expect(restated.opening.recordedThrough).toBe(
    restated.closing.recordedThrough,
  );
  expect(restated.totals).toEqual(before.totals);
  for (const account of [manager, landlord, tenant]) {
    await get(endpoint, account.id).query(query).expect(403);
    await get(endpoint + '/export', account.id)
      .query(query)
      .expect(403);
    await get('/v1/api/finance/dashboard', account.id).expect(403);
  }
  await get(endpoint + '/lines')
    .query({ ...query, limit: 101 })
    .expect(400);
  const exported = await get(endpoint + '/export')
    .query({ ...query, recordedThrough: result.closing.recordedThrough })
    .expect(200);
  const [header, ...records] = parse<string[]>(exported.text);
  expect(header).toHaveLength(12);
  expect(records.every((row) => row.length === 12)).toBe(true);
  expect(records.map((row) => row[0])).toEqual(
    expect.arrayContaining(['metadata', 'balance', 'warning', 'movement']),
  );
  expect(
    records.find((row) => row[0] === 'metadata' && row[2] === 'property')?.[11],
  ).toBe('\'=UNSAFE, "quoted"\nsecond line');
  const balances = records.filter((row) => row[0] === 'balance');
  for (const { kind, ...amounts } of result.totals) {
    for (const [label, amount] of Object.entries(amounts)) {
      expect(
        balances.find((row) => row[1] === kind && row[2] === label)?.[3],
      ).toBe(amount);
    }
  }
  expect(
    await prisma.auditLog.count({
      where: {
        action: 'FINANCIAL_STATEMENT_EXPORTED',
        entityId: unit.propertyId,
      },
    }),
  ).toBe(1);
  await reversePayment(
    captured.id,
    'Reverse the remaining recognised receipt',
    actor,
  );
  const reversed = (
    await get(endpoint + '/lines')
      .query(query)
      .expect(200)
  ).body;
  expect(reversed.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'PENALTY',
        netAllocations: '0.00',
        allocationReversals: '25.00',
        closing: '50.00',
      }),
      expect.objectContaining({
        kind: 'RENT',
        netAllocations: '0.00',
        closing: '15000.00',
      }),
    ]),
  );
  expect(reversed.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: 'ALLOCATION_REVERSAL',
        kind: 'PENALTY',
        impact: '25.00',
      }),
    ]),
  );

  const audit = vi
    .spyOn(auditService, 'log')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    const rejected = await get(endpoint + '/export')
      .query(query)
      .expect(500);
    expect(rejected.headers['content-disposition']).toBeUndefined();
  } finally {
    audit.mockRestore();
  }
  const adjustmentsNeeded = 5001 - reversed.total;
  await prisma.financialAdjustment.createMany({
    data: Array.from({ length: adjustmentsNeeded }, () => ({
      reference: randomUUID(),
      actorId: admin.id,
      rentChargeId: rent.id,
      direction: 'DEBIT',
      amountMinor: 1n,
      effectiveDate: new Date(day()),
      reason: 'CSV export limit fixture',
    })),
  });
  const large = (
    await get(endpoint + '/lines')
      .query({ ...query, limit: 1 })
      .expect(200)
  ).body;
  expect(large.total).toBe(5001);
  const tooLarge = await get(endpoint + '/export')
    .query(query)
    .expect(400);
  expect(tooLarge.body.error.message).toContain('5,000');
  expect(
    await prisma.auditLog.count({
      where: {
        action: 'FINANCIAL_STATEMENT_EXPORTED',
        entityId: unit.propertyId,
      },
    }),
  ).toBe(1);
}, 30000);
it('bridges newly visible backdated adjustments while restating the opening consistently', async () => {
  const admin = await user('ADMIN');
  const actor = { id: admin.id, requestId: randomUUID() };
  const rental = await lease((await user('TENANT')).id);
  const unit = await prisma.unit.findUniqueOrThrow({
    where: { id: rental.unitId },
  });
  const previous = '2024-02-01';
  const priorClock = {
    effectiveDate: new Date(previous),
    recordedAt: new Date(previous + 'T10:00:00Z'),
  };
  // Install historical fixtures with only the current-date guards suspended in this transaction.
  await transact(async (tx, clock) => {
    await tx.$executeRaw`ALTER TABLE rent_charges DISABLE TRIGGER rent_charges_effective_date`;
    await tx.$executeRaw`ALTER TABLE financial_adjustments DISABLE TRIGGER financial_adjustments_effective_date`;
    const rent = await postLockedRent(
      tx,
      priorClock,
      await lockRentLease(tx, rental.id),
      charge(rental.id, 50000n, '01'),
      actor,
    );
    await adjustInTransaction(
      tx,
      { ...clock, effectiveDate: priorClock.effectiveDate },
      { rentChargeId: rent.id },
      {
        direction: 'CREDIT',
        amountMinor: 5000n,
        reason: 'Backdated credit for reporting',
      },
      actor,
    );
    await tx.$executeRaw`ALTER TABLE financial_adjustments ENABLE TRIGGER financial_adjustments_effective_date`;
    await tx.$executeRaw`ALTER TABLE rent_charges ENABLE TRIGGER rent_charges_effective_date`;
  });

  const formerOwner = await user('LANDLORD');
  const currentOwner = await user('LANDLORD');
  const former = await prisma.landlord.create({
    data: { type: 'INDIVIDUAL', name: 'Former owner', userId: formerOwner.id },
  });
  const current = await prisma.landlord.create({
    data: {
      type: 'INDIVIDUAL',
      name: 'Current owner',
      userId: currentOwner.id,
    },
  });
  await prisma.ownershipShare.createMany({
    data: [
      {
        propertyId: unit.propertyId,
        landlordId: former.id,
        percentage: 100,
        startDate: new Date('2024-01-01'),
        endDate: new Date('2024-12-31'),
      },
      {
        propertyId: unit.propertyId,
        landlordId: current.id,
        percentage: 100,
        startDate: new Date('2025-01-01'),
      },
    ],
  });
  const app = createApp();
  const endpoint =
    '/v1/api/finance/statements/properties/' + unit.propertyId + '/lines';
  const query = { startDate: '2024-03-01', endDate: day() };
  const get = (userId: string) =>
    request(app).get(endpoint).set('x-test-user', userId);
  const known = (await get(admin.id).query(query).expect(200)).body;
  expect(known.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'RENT',
        opening: '500.00',
        credits: '-50.00',
        netAdjustments: '-50.00',
        lateRecordedImpact: '-50.00',
        closing: '450.00',
      }),
    ]),
  );
  expect(known.rows).toEqual([
    expect.objectContaining({
      type: 'CREDIT',
      lateRecorded: true,
      impact: '-50.00',
    }),
  ]);
  const restated = (
    await get(admin.id)
      .query({
        ...query,
        mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
        recordedThrough: known.closing.recordedThrough,
      })
      .expect(200)
  ).body;
  expect(restated.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'RENT',
        opening: '450.00',
        credits: '0.00',
        lateRecordedImpact: '0.00',
        closing: '450.00',
      }),
    ]),
  );
  expect(restated.rows).toEqual([]);
  await get(formerOwner.id).query(query).expect(403);
  await get(currentOwner.id).query(query).expect(403);
}, 30000);

it('pins verified property attribution across statement cutoffs, reassignment, allocations and reversals', async () => {
  const admin = await user('ADMIN');
  const tenant = await user('TENANT');
  const outsider = await user('TENANT');
  const rental = await lease(tenant.id);
  const actor = { id: admin.id, requestId: randomUUID() };
  const unit = await prisma.unit.findUniqueOrThrow({
    where: { id: rental.unitId },
  });
  const oldProperty = unit.propertyId;
  const newProperty = await prisma.property.create({
    data: { name: 'New property mapping', reference: randomUUID() },
  });
  const date = day();
  const rent = await postRent(
    {
      leaseId: rental.id,
      amountMinor: 15000n,
      periodStart: date,
      periodEnd: date,
      dueDate: date,
    },
    actor,
  );
  expect(
    await prisma.rentAttributionSnapshot.findUnique({
      where: { rentChargeId: rent.id },
    }),
  ).toMatchObject({
    propertyId: oldProperty,
    unitId: unit.id,
    requiresReview: false,
  });
  const app = createApp();
  const get = (url: string, id = admin.id) =>
    request(app).get(url).set('x-test-user', id);
  const reviewBase = '/v1/api/finance/attribution/charges/' + rent.id;
  const post = (value: object, id = admin.id) =>
    request(app)
      .post(reviewBase + '/reviews')
      .set('x-test-user', id)
      .send(value);
  const statement = (propertyId: string) =>
    '/v1/api/finance/statements/properties/' + propertyId + '/lines';
  const dates = { startDate: date, endDate: date };
  const verified = { ...dates, attributionMode: 'VERIFIED_HISTORICAL' };
  const initial = (
    await get(statement(oldProperty)).query(verified).expect(200)
  ).body;
  expect(initial.attribution).toEqual({
    mode: 'VERIFIED_HISTORICAL',
    recordedThrough: initial.closing.recordedThrough,
  });
  expect(initial.totals).toContainEqual(
    expect.objectContaining({ kind: 'RENT', closing: '150.00' }),
  );
  await new Promise((resolve) => setTimeout(resolve, 5));
  await prisma.unit.update({
    where: { id: unit.id },
    data: { propertyId: newProperty.id },
  });
  expect(
    await prisma.unitAttributionChange.count({ where: { unitId: unit.id } }),
  ).toBe(1);
  const defaultReport = (
    await get(statement(newProperty.id)).query(dates).expect(200)
  ).body;
  expect(defaultReport.attribution.mode).toBe('CURRENT_ASSOCIATION');
  expect(defaultReport.totals).toContainEqual(
    expect.objectContaining({ kind: 'RENT', closing: '150.00' }),
  );
  expect(
    (await get(statement(oldProperty)).query(verified).expect(200)).body.rows,
  ).toEqual([]);
  const exceptions = (
    await get('/v1/api/finance/attribution/exceptions')
      .query({ limit: 100 })
      .expect(200)
  ).body;
  expect(exceptions.rows).toContainEqual(
    expect.objectContaining({
      chargeId: rent.id,
      status: 'POSTING_SNAPSHOT_REQUIRES_REVIEW',
      signedOutstanding: '150.00',
    }),
  );
  const review = {
    priorReviewId: null,
    decision: 'VERIFIED',
    propertyId: oldProperty,
    unitId: unit.id,
    buildingId: null,
    periodStart: date,
    periodEnd: date,
    evidenceReference: 'Historic rent roll reference',
    reason: 'Reviewed the complete billed period',
  };
  await post(review, tenant.id).expect(403);
  await get(reviewBase, outsider.id).expect(403);
  const audit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await post(review).expect(500);
  } finally {
    audit.mockRestore();
  }
  expect(
    await prisma.rentAttributionReview.count({
      where: { rentChargeId: rent.id },
    }),
  ).toBe(0);
  const approved = await post(review).expect(201);
  await post(review).expect(409);
  const penalty = await postPenalty(
    {
      rentChargeId: rent.id,
      amountMinor: 300n,
      principalMinor: 15000n,
      rate: '0.02',
      policyVersion: 'historical-attribution-test',
    },
    actor,
  );
  const received = await capturePayment(
    {
      method: 'MPESA',
      code: randomUUID().replaceAll('-', ''),
      amountMinor: 10000n,
      transactionAt: new Date(Date.now() - 86400000),
    },
    actor,
  );
  await confirmPayment(received.id, { ...actor, id: (await user('ADMIN')).id });
  const allocation = await allocate(
    received.id,
    { rentChargeId: rent.id },
    6000n,
    actor,
  );
  await allocate(received.id, { penaltyEntryId: penalty.id }, 100n, actor);
  await reverseAllocation(allocation.id, 'Reverse late allocation', actor);
  const report = (await get(statement(oldProperty)).query(verified).expect(200))
    .body;
  expect(report.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'RENT',
        type: 'ALLOCATION',
        impact: '-60.00',
      }),
      expect.objectContaining({
        kind: 'RENT',
        type: 'ALLOCATION_REVERSAL',
        impact: '60.00',
      }),
      expect.objectContaining({
        kind: 'PENALTY',
        type: 'ALLOCATION',
        impact: '-1.00',
      }),
    ]),
  );
  expect(report.totals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'RENT', closing: '150.00' }),
      expect.objectContaining({ kind: 'PENALTY', closing: '2.00' }),
    ]),
  );
  const dashboard = (
    await get('/v1/api/finance/dashboard')
      .query({
        propertyId: oldProperty,
        endDate: date,
        attributionMode: 'VERIFIED_HISTORICAL',
        recordedThrough: report.closing.recordedThrough,
      })
      .expect(200)
  ).body;
  const arrears = (
    await get('/v1/api/finance/arrears/summary')
      .query({
        propertyId: oldProperty,
        businessDate: date,
        attributionMode: 'VERIFIED_HISTORICAL',
        recordedThrough: report.closing.recordedThrough,
      })
      .expect(200)
  ).body;
  expect(dashboard.amounts.outstandingRent).toBe(arrears.rawOutstanding);
  expect(arrears.rawOutstanding).toBe('150.00');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await post({
    priorReviewId: approved.body.id,
    decision: 'DISPUTED',
    periodStart: date,
    periodEnd: date,
    evidenceReference: 'Conflicting historical schedule',
    reason: 'Timeline dispute reopened for reconciliation',
  }).expect(201);
  expect(
    (await get(statement(oldProperty)).query(verified).expect(200)).body.rows,
  ).toEqual([]);
  const restated = (
    await get(statement(oldProperty))
      .query({
        ...verified,
        mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
        recordedThrough: report.closing.recordedThrough,
      })
      .expect(200)
  ).body;
  expect(restated.totals).toEqual(report.totals);
  expect(restated.attribution.recordedThrough).toBe(
    report.closing.recordedThrough,
  );
  const earlier = (
    await get(statement(oldProperty))
      .query({ ...verified, recordedThrough: initial.closing.recordedThrough })
      .expect(200)
  ).body;
  expect(earlier.rows).toHaveLength(1);
  const self = (
    await get(
      '/v1/api/leases/' + rental.id + '/financial-summary',
      tenant.id,
    ).expect(200)
  ).body;
  expect(self.balances.rentOutstanding).toBe('150.00');
  await get(
    '/v1/api/leases/' + rental.id + '/financial-summary',
    outsider.id,
  ).expect(404);
}, 30000);

it('captures the committed location in a posting race and leaves legacy rows unresolved until evidence is recorded', async () => {
  const admin = await user('ADMIN');
  const actor = { id: admin.id, requestId: randomUUID() };
  const rental = await lease((await user('TENANT')).id);
  const moved = await prisma.property.create({
    data: { name: 'Reassigned property', reference: randomUUID() },
  });
  const date = day();
  const old = await prisma.rentCharge.create({
    data: {
      reference: 'RCH-2001-' + String(Date.now()),
      amountMinor: 500n,
      actorId: admin.id,
      leaseId: rental.id,
      billedUnitId: rental.unitId,
      periodStart: new Date('2024-01-01'),
      periodEnd: new Date('2024-01-28'),
      dueDate: new Date('2024-02-01'),
      effectiveDate: new Date(date),
      postedAt: new Date(),
      status: 'POSTED',
    },
  });
  let movedLocked!: () => void;
  const writing = new Promise<void>((resolve) => {
    movedLocked = resolve;
  });
  let commitMove!: () => void;
  const allowCommit = new Promise<void>((resolve) => {
    commitMove = resolve;
  });
  const moving = prisma.$transaction(async (tx) => {
    await tx.unit.update({
      where: { id: rental.unitId },
      data: { propertyId: moved.id },
    });
    movedLocked();
    await allowCommit;
  });
  await writing;
  const posting = postRent(
    {
      leaseId: rental.id,
      amountMinor: 10000n,
      periodStart: date,
      periodEnd: date,
      dueDate: date,
    },
    actor,
  );
  await new Promise((resolve) => setTimeout(resolve, 25));
  commitMove();
  const [, posted] = await Promise.all([moving, posting]);
  expect(
    await prisma.rentAttributionSnapshot.findUnique({
      where: { rentChargeId: posted.id },
    }),
  ).toMatchObject({ propertyId: moved.id, unitId: rental.unitId });
  const app = createApp();
  const exception = await request(app)
    .get('/v1/api/finance/attribution/exceptions')
    .set('x-test-user', admin.id)
    .query({ limit: 100 })
    .expect(200);
  expect(exception.body.rows).toContainEqual(
    expect.objectContaining({
      chargeId: old.id,
      status: 'MISSING_HISTORICAL_ATTRIBUTION',
      signedOutstanding: '5.00',
    }),
  );
}, 30000);
