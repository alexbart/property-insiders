import { createHash } from 'node:crypto';
import { Prisma, type Payment } from '@prisma/client';
import { prisma } from '@lib/prisma';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import {
  allocatedFunds,
  appendLockedAllocation,
  lockPayment,
  lockTargets,
  outstanding,
  transact,
} from './finance-posting';
import { entryAmount, moneyString } from './money';

type Tx = Prisma.TransactionClient;
type Line = { rentChargeId: string; amountMinor: bigint };
export type AllocationPlan = { tenantId: string; items: Line[] };
const hash = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');
const dateOnly = (value: Date) => value.toISOString().slice(0, 10);
const inputs = (plan: AllocationPlan) =>
  plan.items.map((item) => [item.rentChargeId, item.amountMinor.toString()]);

async function funds(tx: Tx, payment: Payment, tenantId: string) {
  if (payment.status !== 'CONFIRMED' || !payment.activeRecognition)
    throw new ConflictError('Only confirmed funds may be allocated');
  if (
    !(await tx.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    }))
  )
    throw new NotFoundError('Tenant');
  const differentTenant = await tx.paymentAllocation.findFirst({
    where: {
      paymentId: payment.id,
      reversal: null,
      OR: [
        { rentCharge: { lease: { tenantId: { not: tenantId } } } },
        {
          penaltyEntry: {
            rentCharge: { lease: { tenantId: { not: tenantId } } },
          },
        },
      ],
    },
    select: { id: true },
  });
  if (differentTenant)
    throw new ConflictError(
      'This receipt already has allocations for a different tenant',
    );
  const allocated = await allocatedFunds(tx, payment.id);
  const available = payment.amountMinor - allocated;
  if (available < 0n)
    throw new ConflictError('The payment balance requires reconciliation');
  return { allocated, available };
}

async function evaluate(tx: Tx, payment: Payment, plan: AllocationPlan) {
  const ids = plan.items.map((line) => line.rentChargeId);
  if (!ids.length || ids.length > 25)
    throw new ValidationError('Select 1–25 rent charges');
  if (new Set(ids).size !== ids.length)
    throw new ValidationError('Each rent charge may appear only once');
  const { allocated, available } = await funds(tx, payment, plan.tenantId);
  let remaining = available;
  const charges = await tx.rentCharge.findMany({
    where: { id: { in: ids }, lease: { tenantId: plan.tenantId } },
    select: { id: true, reference: true, dueDate: true, leaseId: true },
  });
  if (charges.length !== ids.length)
    throw new ConflictError(
      'All rent charges must belong to the selected tenant',
    );
  const lines = [];
  for (const line of plan.items) {
    entryAmount(line.amountMinor);
    const charge = charges.find(({ id }) => id === line.rentChargeId)!;
    const due = await outstanding(tx, { rentChargeId: charge.id });
    if (line.amountMinor > due)
      throw new ConflictError('Allocation exceeds the outstanding rent charge');
    if (line.amountMinor > remaining)
      throw new ConflictError(
        'Requested allocations exceed the unallocated payment balance',
      );
    lines.push({ ...line, due, availableBefore: remaining, charge });
    remaining -= line.amountMinor;
  }
  return {
    lines,
    response: {
      paymentId: payment.id,
      paymentReference: payment.reference,
      tenantId: plan.tenantId,
      originalAmount: moneyString(payment.amountMinor),
      netRecognisedAmount: moneyString(payment.amountMinor),
      allocatedBefore: moneyString(allocated),
      availableBefore: moneyString(available),
      remaining: moneyString(remaining),
      warnings: remaining > 0n ? ['UNALLOCATED_REMAINDER'] : [],
      fingerprint: hash([
        payment.id,
        plan.tenantId,
        inputs(plan),
        payment.amountMinor.toString(),
        allocated.toString(),
        lines.map(({ due }) => due.toString()),
      ]),
      rows: lines.map(({ charge, due, amountMinor }) => ({
        rentChargeId: charge.id,
        reference: charge.reference,
        leaseId: charge.leaseId,
        dueDate: dateOnly(charge.dueDate),
        outstandingBefore: moneyString(due),
        amount: moneyString(amountMinor),
        outstandingAfter: moneyString(due - amountMinor),
      })),
    },
  };
}

export async function previewAllocation(
  paymentId: string,
  plan: AllocationPlan,
) {
  return prisma.$transaction(
    async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new NotFoundError('Payment');
      return (await evaluate(tx, payment, plan)).response;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function suggestAllocations(
  paymentId: string,
  tenantId: string,
  page: number,
  search?: string,
) {
  return prisma.$transaction(
    async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new NotFoundError('Payment');
      const { available } = await funds(tx, payment, tenantId);
      const filter = search?.replace(/[\\%_]/g, '\\$&');
      const charges = await tx.$queryRaw<
        Array<{
          id: string;
          reference: string;
          leaseId: string;
          leaseReference: string;
          dueDate: string;
          balance: string;
        }>
      >`
      SELECT c.id, c.reference, c.lease_id AS "leaseId", l.reference AS "leaseReference", c.due_date::text AS "dueDate", b.balance::text
      FROM rent_charges c JOIN leases l ON l.id=c.lease_id
      CROSS JOIN LATERAL (SELECT c.amount_minor + coalesce((
        SELECT sum(CASE WHEN direction='DEBIT' THEN amount_minor ELSE -amount_minor END)
        FROM financial_adjustments j WHERE j.rent_charge_id=c.id
      ),0) - coalesce((
        SELECT sum(a.allocated_amount_minor) FROM payment_allocations a WHERE a.rent_charge_id=c.id
        AND NOT EXISTS (SELECT 1 FROM financial_reversals r WHERE r.allocation_id=a.id)
      ),0) AS balance) b
      WHERE l.tenant_id=${tenantId} AND c.status='POSTED' AND b.balance > 0
      ${filter ? Prisma.sql`AND (c.reference ILIKE ${'%' + filter + '%'} OR l.reference ILIKE ${'%' + filter + '%'})` : Prisma.empty}
      ORDER BY c.due_date, c.id LIMIT 26 OFFSET ${(page - 1) * 25}`;
      let remainder = page === 1 ? available : 0n;
      return {
        available: moneyString(available),
        hasNext: charges.length > 25,
        page,
        rows: charges.slice(0, 25).map(({ balance, ...charge }) => {
          const due = BigInt(balance);
          const suggestion = due < remainder ? due : remainder;
          remainder -= suggestion;
          return {
            ...charge,
            outstanding: moneyString(due),
            suggested: moneyString(suggestion),
          };
        }),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function postAllocationBatch(
  paymentId: string,
  plan: AllocationPlan,
  fingerprint: string,
  key: string,
  actor: { id: string; requestId: string },
) {
  const requestHash = hash([
    paymentId,
    plan.tenantId,
    inputs(plan),
    fingerprint,
  ]);
  return transact(async (tx, clock) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['rent-allocation', actor.id, key])},0))`;
    const prior = await tx.paymentAllocationRequest.findUnique({
      where: { actorId_key: { actorId: actor.id, key } },
    });
    if (prior) {
      if (prior.fingerprint !== requestHash)
        throw new ConflictError(
          'The idempotency key belongs to different allocation instructions',
        );
      return prior.result;
    }
    const payment = await lockPayment(tx, paymentId);
    await lockTargets(
      tx,
      plan.items.map(({ rentChargeId }) => ({ rentChargeId })),
    );
    const calculated = await evaluate(tx, payment, plan);
    if (calculated.response.fingerprint !== fingerprint)
      throw new ConflictError('Allocation preview is stale. Preview again.');
    const rows = [];
    for (const line of calculated.lines) {
      const allocation = await appendLockedAllocation(
        tx,
        clock,
        actor,
        payment,
        { rentChargeId: line.rentChargeId },
        line.amountMinor,
        line.availableBefore,
        line.due,
      );
      rows.push({
        id: allocation.id,
        reference: allocation.reference,
        rentChargeId: line.rentChargeId,
        amount: moneyString(line.amountMinor),
      });
    }
    const result = {
      paymentId,
      effectiveDate: dateOnly(clock.effectiveDate),
      recordedAt: clock.recordedAt.toISOString(),
      remaining: calculated.response.remaining,
      allocations: rows,
    };
    await tx.paymentAllocationRequest.create({
      data: {
        actorId: actor.id,
        key,
        paymentId,
        fingerprint: requestHash,
        ...clock,
        result,
      },
    });
    return result;
  });
}
