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
  allocate,
  capturePayment,
  confirmPayment,
  correctCapture,
  postPenalty,
  postRent,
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
  await expect(confirmPayment(captured.id, actor)).rejects.toThrow(/different administrator/);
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
  await confirmPayment(replacement.id, { ...actor, id: (await user('ADMIN')).id });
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
