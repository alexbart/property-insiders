import { createHash } from 'node:crypto';
import { Prisma, type Payment, type PaymentMethod } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { nairobiDate, yearlyReference } from '@lib/yearly-reference';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { entryAmount, moneyString } from './money';
import { findDarajaLeaseMatches } from './daraja-lease-match';

export type Tx = Prisma.TransactionClient;
export type Actor = {
  id: string;
  requestId: string;
  ip?: string;
  userAgentHash?: string;
};
type RentActor = Actor | { id: null; requestId: string };
export class RentBillingAuditError extends Error {
  constructor() {
    super('Rent charge could not be audited');
  }
}
export class RentOverlapError extends ConflictError {
  constructor() {
    super('A posted rent period already overlaps these dates');
  }
}
export type Clock = { recordedAt: Date; effectiveDate: Date };
export type Target =
  | { rentChargeId: string; penaltyEntryId?: never }
  | { penaltyEntryId: string; rentChargeId?: never };
export type Capture = {
  method: PaymentMethod;
  code?: string;
  amountMinor: bigint;
  transactionAt: Date;
  payerName?: string;
  payerPhone?: string;
  accountReference?: string;
  notes?: string;
  paybillNumber?: string;
  suggestedTenantId?: string;
  suggestedLeaseId?: string;
};
export type PaymentReversal =
  | { kind: 'INTERNAL' }
  | { kind: 'EXTERNAL_REVERSAL' | 'REFUND'; evidenceCode: string };

const conflict = (message: string): never => {
  throw new ConflictError(message);
};
const keyFor = (target: Target) => target.rentChargeId ?? target.penaltyEntryId;
const date = (value: string) => {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new ValidationError('Use valid calendar dates');
  return new Date(value);
};
function requiredReason(value: string) {
  const reason = value.trim();
  if (!reason || reason.length > 1000)
    throw new ValidationError('Enter a correction reason of 1–1000 characters');
  return reason;
}
export function normalizedMpesaCode(input: string) {
  const code = input.trim().toUpperCase();
  if (
    !/^[A-Z0-9]{5,32}$/.test(code) ||
    !/^[A-Za-z0-9]{5,32}$/.test(input.trim())
  ) {
    throw new ValidationError('Enter an alphanumeric M-Pesa transaction code');
  }
  return code;
}

export function isTransactionConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const sqlState = error.meta?.['code'];
  return (
    error.code === 'P2034' ||
    (error.code === 'P2010' &&
      (sqlState === '40001' || sqlState === '40P01' || sqlState === '55P03'))
  );
}

export async function transact<T>(
  run: (tx: Tx, clock: Clock) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const [row] = await tx.$queryRaw<
            Array<{ instant: Date }>
          >`SELECT now() AS instant`;
          const recordedAt = row!.instant;
          return run(tx, {
            recordedAt,
            effectiveDate: new Date(nairobiDate(recordedAt)),
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (
          (isTransactionConflict(error) && attempt < 4) ||
          (error.code === 'P2002' && attempt === 0)
        )
          continue;
        if (error.code === 'P2002')
          throw new ConflictError(
            'A financial record already exists for this operation',
          );
      }
      throw error;
    }
  }
}

async function fields<A extends RentActor>(
  tx: Tx,
  clock: Clock,
  actor: A,
  prefix: string,
) {
  const year = clock.effectiveDate.getUTCFullYear();
  const reference = await yearlyReference(
    prefix,
    year,
    (key) =>
      tx.financialReferenceSequence.upsert({
        where: { prefix_year: { prefix, year: key } },
        create: { prefix, year: key, value: 1 },
        update: { value: { increment: 1 } },
      }),
    6,
  );
  return { ...clock, reference, currency: 'KES', actorId: actor.id as A['id'] };
}

async function audited(
  tx: Tx,
  actor: RentActor,
  entity: string,
  row: { id: string; reference: string },
  action: string,
  values: Record<string, unknown>,
  previous?: Record<string, unknown>,
) {
  await auditService.logInTransaction(tx, {
    actorType: actor.id === null ? ActorType.SYSTEM : ActorType.USER,
    ...(actor.id === null
      ? { metadata: { systemActor: 'rent-billing' } }
      : {
          userId: actor.id,
          ...(actor.ip || actor.userAgentHash
            ? {
                metadata: {
                  ...(actor.ip ? { ip: actor.ip } : {}),
                  ...(actor.userAgentHash
                    ? { userAgentHash: actor.userAgentHash }
                    : {}),
                },
              }
            : {}),
        }),
    requestId: actor.requestId,
    entity,
    entityId: row.id,
    action,
    newValues: { reference: row.reference, ...values },
    ...(previous ? { oldValues: previous } : {}),
  });
}

export async function lockPayment(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM payments WHERE id = ${id} FOR UPDATE`;
  const payment = await tx.payment.findUnique({ where: { id } });
  if (!payment) throw new NotFoundError('Payment', id);
  return payment;
}

async function lockIdentity(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM external_payment_transactions WHERE id = ${id} FOR UPDATE`;
}

async function findPayment(tx: Tx, id: string) {
  const row = await tx.payment.findUnique({ where: { id } });
  if (!row) throw new NotFoundError('Payment', id);
  return row;
}

export async function lockTargets(tx: Tx, targets: Target[]) {
  const rents = new Set(
    targets.flatMap((t) => (t.rentChargeId ? [t.rentChargeId] : [])),
  );
  const penalties = [
    ...new Set(
      targets.flatMap((t) => (t.penaltyEntryId ? [t.penaltyEntryId] : [])),
    ),
  ].sort();
  if (penalties.length) {
    const rows = await tx.penaltyEntry.findMany({
      where: { id: { in: penalties } },
      select: { rentChargeId: true },
    });
    if (rows.length !== penalties.length) throw new NotFoundError('Penalty');
    for (const row of rows) rents.add(row.rentChargeId);
  }
  for (const id of [...rents].sort())
    await tx.$queryRaw`SELECT id FROM rent_charges WHERE id = ${id} FOR UPDATE`;
  for (const id of penalties)
    await tx.$queryRaw`SELECT id FROM penalty_entries WHERE id = ${id} FOR UPDATE`;
}

async function obligation(tx: Tx, target: Target) {
  if (target.rentChargeId) {
    const charge = await tx.rentCharge.findUnique({
      where: { id: target.rentChargeId },
    });
    if (!charge) throw new NotFoundError('Rent charge', target.rentChargeId);
    if (charge.status !== 'POSTED')
      conflict('Only a posted charge can be settled');
    return charge;
  }
  const penalty = await tx.penaltyEntry.findUnique({
    where: { id: target.penaltyEntryId! },
  });
  if (!penalty) throw new NotFoundError('Penalty', target.penaltyEntryId);
  return penalty;
}

function targetOf(row: {
  rentChargeId: string | null;
  penaltyEntryId: string | null;
}): Target {
  return row.rentChargeId
    ? { rentChargeId: row.rentChargeId }
    : { penaltyEntryId: row.penaltyEntryId! };
}

export async function outstanding(tx: Tx, target: Target) {
  const original = await obligation(tx, target);
  const column = target.rentChargeId
    ? Prisma.sql`rent_charge_id`
    : Prisma.sql`penalty_entry_id`;
  const id = keyFor(target);
  const [row] = await tx.$queryRaw<
    Array<{ adjustment: string; allocated: string }>
  >(Prisma.sql`
    SELECT
      (SELECT coalesce(sum(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE -amount_minor END), 0)::text
        FROM financial_adjustments WHERE ${column} = ${id}) AS adjustment,
      (SELECT coalesce(sum(a.allocated_amount_minor), 0)::text FROM payment_allocations a
        WHERE a.${column} = ${id} AND NOT EXISTS (
          SELECT 1 FROM financial_reversals r WHERE r.allocation_id = a.id
        )) AS allocated
  `);
  return (
    original.amountMinor + BigInt(row!.adjustment) - BigInt(row!.allocated)
  );
}

type RentInput = {
  leaseId: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  amountMinor: bigint;
};

export async function lockRentLease(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM leases WHERE id = ${id} FOR UPDATE`;
  const lease = await tx.lease.findUnique({ where: { id } });
  if (!lease) throw new NotFoundError('Lease', id);
  await tx.$queryRaw`SELECT id FROM units WHERE id = ${lease.unitId} FOR UPDATE`;
  return lease;
}

export async function postRent(input: RentInput, actor: Actor) {
  return transact(async (tx, clock) => {
    const lease = await lockRentLease(tx, input.leaseId);
    return postLockedRent(tx, clock, lease, input, actor);
  });
}

export async function postLockedRent(
  tx: Tx,
  clock: Clock,
  lease: Awaited<ReturnType<typeof lockRentLease>>,
  input: RentInput,
  actor: RentActor,
  billingSnapshot?: Prisma.InputJsonValue,
) {
  const periodStart = date(input.periodStart);
  const periodEnd = date(input.periodEnd);
  const dueDate = date(input.dueDate);
  if (periodEnd < periodStart)
    throw new ValidationError('Billing period is reversed');
  if (
    !lease.activatedAt ||
    ['DRAFT', 'SCHEDULED', 'CANCELLED'].includes(lease.status)
  )
    conflict('The lease has never been activated');
  const end = lease.actualEndDate ?? lease.endDate;
  if (periodStart < lease.startDate || (end && periodEnd > end))
    conflict('Billing period is outside the lease');
  if (
    await tx.rentCharge.findFirst({
      where: {
        lease: { unitId: lease.unitId },
        status: 'POSTED',
        periodStart: { lte: periodEnd },
        periodEnd: { gte: periodStart },
      },
      select: { id: true },
    })
  )
    throw new RentOverlapError();
  const unit = await tx.unit.findUniqueOrThrow({
    where: { id: lease.unitId },
    select: { id: true, propertyId: true, buildingId: true },
  });
  if (unit.buildingId) {
    const [building] = await tx.$queryRaw<Array<{ property_id: string }>>`
      SELECT property_id FROM buildings WHERE id=${unit.buildingId} FOR SHARE
    `;
    if (building?.property_id !== unit.propertyId)
      conflict('The billed unit and building belong to different properties');
  }
  const row = await tx.rentCharge.create({
    data: {
      ...(await fields(tx, clock, actor, 'RCH')),
      leaseId: input.leaseId,
      billedUnitId: lease.unitId,
      ...(actor.id === null ? { systemActor: 'rent-billing' } : {}),
      ...(billingSnapshot === undefined ? {} : { billingSnapshot }),
      periodStart,
      periodEnd,
      dueDate,
      amountMinor: entryAmount(input.amountMinor),
      status: 'POSTED',
      postedAt: clock.recordedAt,
    },
  });
  await tx.rentAttributionSnapshot.create({
    data: {
      rentChargeId: row.id,
      unitId: unit.id,
      propertyId: unit.propertyId,
      buildingId: unit.buildingId,
      capturedAt: clock.recordedAt,
      capturedOn: clock.effectiveDate,
      requiresReview: periodStart.getTime() !== clock.effectiveDate.getTime(),
    },
  });
  try {
    await audited(tx, actor, 'RentCharge', row, 'RENT_CHARGE_POSTED', {
      amount: moneyString(row.amountMinor),
      leaseId: row.leaseId,
      propertyId: unit.propertyId,
      unitId: unit.id,
      ...(billingSnapshot === undefined ? {} : { billing: billingSnapshot }),
    });
  } catch (error) {
    if (billingSnapshot !== undefined && !isTransactionConflict(error))
      throw new RentBillingAuditError();
    throw error;
  }
  return row;
}

async function identity(tx: Tx, clock: Clock, code: string) {
  const key = {
    provider: 'MPESA',
    namespace: 'DEFAULT',
    normalizedCode: normalizedMpesaCode(code),
  };
  return tx.externalPaymentTransaction.upsert({
    where: { provider_namespace_normalizedCode: key },
    create: { ...key, recordedAt: clock.recordedAt },
    update: {},
  });
}

function validateCapture(input: Capture, clock: Clock) {
  entryAmount(input.amountMinor);
  if ((input.method === 'MPESA') !== Boolean(input.code))
    throw new ValidationError(
      'Only M-Pesa requires an external transaction code',
    );
  if (
    !Number.isFinite(input.transactionAt.getTime()) ||
    input.transactionAt > clock.recordedAt
  ) {
    throw new ValidationError(
      'Payment transaction time must be valid and not in the future',
    );
  }
}

async function insertCapture(
  tx: Tx,
  clock: Clock,
  actor: Actor,
  input: Capture,
  externalId: string | null,
  replacesPaymentId?: string,
) {
  const { code: _code, ...details } = input;
  if (input.suggestedLeaseId) {
    const lease = await tx.lease.findUnique({
      where: { id: input.suggestedLeaseId },
      select: { tenantId: true },
    });
    if (
      !lease ||
      (input.suggestedTenantId && lease.tenantId !== input.suggestedTenantId)
    )
      throw new ValidationError(
        'Select a lease associated with the suggested tenant',
      );
    details.suggestedTenantId = lease.tenantId;
  } else if (
    input.suggestedTenantId &&
    !(await tx.tenant.findUnique({
      where: { id: input.suggestedTenantId },
      select: { id: true },
    }))
  )
    throw new ValidationError('Suggested tenant was not found');
  const row = await tx.payment.create({
    data: {
      ...details,
      ...(await fields(tx, clock, actor, 'PAY')),
      externalTransactionId: externalId,
      ...(replacesPaymentId ? { replacesPaymentId } : {}),
    },
  });
  await audited(tx, actor, 'Payment', row, 'PAYMENT_CAPTURED', {
    amount: moneyString(row.amountMinor),
    transactionAt: row.transactionAt.toISOString(),
    replacesPaymentId,
  });
  return row;
}

function captureFingerprint(input: Capture, prefix: string[] = []) {
  const values = [
    ...prefix,
    input.method,
    input.code ? normalizedMpesaCode(input.code) : null,
    input.amountMinor.toString(),
    input.transactionAt.toISOString(),
    input.payerName ?? null,
    input.payerPhone ?? null,
    input.accountReference ?? null,
    input.notes ?? null,
  ];
  if (input.paybillNumber || input.suggestedTenantId || input.suggestedLeaseId)
    values.push(
      input.paybillNumber ?? null,
      input.suggestedTenantId ?? null,
      input.suggestedLeaseId ?? null,
    );
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

async function replayCapture(
  tx: Tx,
  scope: string,
  key: string,
  fingerprint: string,
) {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(key))
    throw new ValidationError('Invalid idempotency key');
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${JSON.stringify([scope, key])}, 0))`;
  const prior = await tx.financialCaptureKey.findUnique({
    where: { scope_key: { scope, key } },
    include: { payment: true },
  });
  if (prior && prior.fingerprint !== fingerprint)
    conflict('This idempotency key belongs to a different payment capture');
  return prior?.payment;
}

export async function capturePayment(
  input: Capture,
  actor: Actor,
  idempotencyKey?: string,
) {
  return transact(async (tx, clock) => {
    validateCapture(input, clock);
    const scope = `payment-capture:${actor.id}`;
    const fingerprint = captureFingerprint(input);
    if (idempotencyKey !== undefined) {
      const prior = await replayCapture(tx, scope, idempotencyKey, fingerprint);
      if (prior) return prior;
    }
    const external = input.code ? await identity(tx, clock, input.code) : null;
    if (external) {
      await lockIdentity(tx, external.id);
      if (
        external.quarantinedAt ||
        (await tx.payment.findFirst({
          where: { externalTransactionId: external.id },
          select: { id: true },
        })) ||
        (await tx.reversal.findUnique({
          where: { externalEvidenceId: external.id },
          select: { id: true },
        }))
      ) {
        conflict('This M-Pesa transaction identity is already recorded');
      }
    }
    const row = await insertCapture(
      tx,
      clock,
      actor,
      input,
      external?.id ?? null,
    );
    if (idempotencyKey !== undefined) {
      await tx.financialCaptureKey.create({
        data: {
          scope,
          key: idempotencyKey,
          fingerprint,
          paymentId: row.id,
          recordedAt: clock.recordedAt,
        },
      });
    }
    return row;
  });
}

function sandboxStagingOrigin() {
  return process.env['CORS_ORIGIN'] === 'https://staging.property-insiders.co.ke' && !process.env['VERCEL'];
}

export function sandboxCaptureEnabled() {
  return sandboxStagingOrigin() &&
    process.env['DARAJA_SANDBOX_CAPTURE_ENABLED'] === 'true' &&
    process.env['DARAJA_SANDBOX_ENABLED'] === 'true';
}

export async function linkVerifiedSandboxReceipt(id: string, verificationRef: string, actor: Actor) {
  if (!sandboxCaptureEnabled()) throw new NotFoundError('Sandbox receipt capture');
  return transact(async (tx, clock) => {
    const snapshot = await tx.darajaSandboxReceipt.findUnique({
      where: { id }, select: { transactionCode: true },
    });
    if (!snapshot) throw new NotFoundError('Daraja sandbox receipt');
    const external = await identity(tx, clock, snapshot.transactionCode);
    await lockIdentity(tx, external.id);
    await tx.$queryRaw`SELECT id FROM daraja_sandbox_receipts WHERE id = ${id} FOR UPDATE`;
    const receipt = await tx.darajaSandboxReceipt.findUniqueOrThrow({ where: { id } });
    if (receipt.conflictAt) conflict('Resolve the conflicting sandbox receipt before linking it');
    if (receipt.paymentId) {
      if (receipt.verificationRef !== verificationRef) conflict('This receipt already has a different verification reference');
      return { payment: await findPayment(tx, receipt.paymentId), created: false };
    }
    if (external.quarantinedAt || await tx.reversal.findUnique({ where: { externalEvidenceId: external.id } }))
      conflict('This M-Pesa transaction identity is unavailable');
    const captures = await tx.payment.findMany({
      where: { externalTransactionId: external.id }, take: 2,
    });
    if (captures.length > 1) conflict('Multiple captures exist for this transaction. Reconcile them before linking');
    let payment = captures[0];
    const created = !payment;
    if (payment) {
      payment = await lockPayment(tx, payment.id);
      if (payment.method !== 'MPESA' || !['PENDING_CONFIRMATION', 'CONFIRMED'].includes(payment.status) ||
          payment.amountMinor !== receipt.amountMinor || payment.paybillNumber !== receipt.shortcode ||
          payment.transactionAt.getTime() !== receipt.transactionAt.getTime() ||
          payment.accountReference !== receipt.accountReference) {
        conflict('The existing capture differs from the verified receipt. Reconcile it before linking');
      }
      if (await tx.darajaSandboxReceipt.findUnique({ where: { paymentId: payment.id } }))
        conflict('This capture is already linked to another sandbox receipt');
    } else {
      const matches = await findDarajaLeaseMatches(tx, receipt.accountReference, receipt.transactionAt);
      const lease = matches.length === 1 ? matches[0] : undefined;
      const input: Capture = {
        ...(lease ? { suggestedTenantId: lease.tenantId, suggestedLeaseId: lease.id } : {}),
        method: 'MPESA', code: receipt.transactionCode, amountMinor: receipt.amountMinor,
        transactionAt: receipt.transactionAt, paybillNumber: receipt.shortcode,
        ...(receipt.accountReference ? { accountReference: receipt.accountReference } : {}),
      };
      validateCapture(input, clock);
      payment = await insertCapture(tx, clock, actor, input, external.id);
    }
    await tx.darajaSandboxReceipt.update({
      where: { id },
      data: { paymentId: payment.id, verifiedById: actor.id, verifiedAt: clock.recordedAt, verificationRef },
    });
    await audited(tx, actor, 'Payment', payment, 'DARAJA_SANDBOX_RECEIPT_LINKED', {
      receiptId: id, verificationRef, created,
    });
    return { payment, created };
  });
}

async function recognize(tx: Tx, clock: Clock, actor: Actor, payment: Payment) {
  if (payment.status === 'CONFIRMED') return payment;
  if (payment.status !== 'PENDING_CONFIRMATION')
    conflict('Only a pending payment can be confirmed');
  if (sandboxStagingOrigin()) {
    await tx.$queryRaw`SELECT id FROM daraja_sandbox_receipts WHERE payment_id = ${payment.id} FOR UPDATE`;
    const sandboxEvidence = await tx.darajaSandboxReceipt.findUnique({
      where: { paymentId: payment.id }, select: { verifiedById: true, conflictAt: true },
    });
    if (sandboxEvidence) {
      if (!sandboxCaptureEnabled()) throw new ForbiddenError('Sandbox payment confirmation is disabled');
      if (sandboxEvidence.conflictAt) conflict('Resolve the conflicting sandbox receipt before confirmation');
      if (sandboxEvidence.verifiedById === actor.id)
        throw new ForbiddenError('A different administrator must confirm this receipt-linked payment');
    }
  }
  if (payment.externalTransactionId) {
    const external = await tx.externalPaymentTransaction.findUniqueOrThrow({
      where: { id: payment.externalTransactionId },
    });
    if (
      external.quarantinedAt ||
      (await tx.reversal.findUnique({
        where: { externalEvidenceId: external.id },
        select: { id: true },
      })) ||
      (await tx.payment.findFirst({
        where: { externalTransactionId: external.id, activeRecognition: true },
        select: { id: true },
      }))
    ) {
      conflict('This external identity is unavailable for recognition');
    }
  }
  const row = await tx.payment.update({
    where: { id: payment.id },
    data: {
      status: 'CONFIRMED',
      activeRecognition: true,
      confirmedAt: clock.recordedAt,
      confirmedBy: actor.id,
      effectiveDate: clock.effectiveDate,
    },
  });
  await audited(
    tx,
    actor,
    'Payment',
    row,
    'PAYMENT_CONFIRMED',
    { amount: moneyString(row.amountMinor), status: row.status },
    { status: payment.status },
  );
  return row;
}

export async function confirmPayment(
  id: string,
  actor: Actor,
  manualMpesa = false,
) {
  return transact(async (tx, clock) => {
    const payment = await findPayment(tx, id);
    if (payment.externalTransactionId)
      await lockIdentity(tx, payment.externalTransactionId);
    const locked = await lockPayment(tx, id);
    if (manualMpesa && locked.method !== 'MPESA')
      throw new NotFoundError('Payment capture');
    if (locked.method === 'MPESA' && locked.actorId === actor.id)
      throw new ForbiddenError(
        'A different administrator must confirm this payment',
      );
    return recognize(tx, clock, actor, locked);
  });
}

export async function rejectPayment(
  id: string,
  reason: string,
  actor: Actor,
  manualMpesa = false,
) {
  const note = requiredReason(reason);
  return transact(async (tx) => {
    const payment = await lockPayment(tx, id);
    if (manualMpesa && payment.method !== 'MPESA')
      throw new NotFoundError('Payment capture');
    if (payment.status !== 'PENDING_CONFIRMATION')
      conflict('Only a pending payment can be rejected');
    const row = await tx.payment.update({
      where: { id },
      data: { status: 'REJECTED' },
    });
    await audited(
      tx,
      actor,
      'Payment',
      row,
      'PAYMENT_REJECTED',
      { status: row.status, reason: note },
      { status: payment.status },
    );
    return row;
  });
}

export async function allocatedFunds(tx: Tx, paymentId: string) {
  const [result] = await tx.$queryRaw<Array<{ amount: string }>>`
    SELECT coalesce(sum(a.allocated_amount_minor),0)::text AS amount FROM payment_allocations a
    WHERE a.payment_id = ${paymentId} AND NOT EXISTS
      (SELECT 1 FROM financial_reversals r WHERE r.allocation_id = a.id)`;
  return BigInt(result?.amount ?? '0');
}

export async function appendLockedAllocation(
  tx: Tx,
  clock: Clock,
  actor: Actor,
  payment: Payment,
  target: Target,
  amountMinor: bigint,
  available: bigint,
  due: bigint,
) {
  const row = await tx.paymentAllocation.create({
    data: {
      ...(await fields(tx, clock, actor, 'ALC')),
      paymentId: payment.id,
      ...target,
      allocatedAmountMinor: amountMinor,
    },
  });
  await audited(tx, actor, 'PaymentAllocation', row, 'PAYMENT_ALLOCATED', {
    paymentId: payment.id,
    paymentReference: payment.reference,
    targetId: keyFor(target),
    amount: moneyString(amountMinor),
    availableBefore: moneyString(available),
    availableAfter: moneyString(available - amountMinor),
    outstandingBefore: moneyString(due),
    outstandingAfter: moneyString(due - amountMinor),
  });
  return row;
}

export async function allocate(
  paymentId: string,
  target: Target,
  amountMinor: bigint,
  actor: Actor,
) {
  entryAmount(amountMinor);
  return transact(async (tx, clock) => {
    const payment = await lockPayment(tx, paymentId);
    if (!payment.activeRecognition || payment.status !== 'CONFIRMED')
      conflict('Only confirmed funds may be allocated');
    await lockTargets(tx, [target]);
    const available =
      payment.amountMinor - (await allocatedFunds(tx, paymentId));
    if (amountMinor > available)
      conflict('Allocation exceeds unallocated funds');
    const due = await outstanding(tx, target);
    if (amountMinor > due)
      conflict('Allocation exceeds the outstanding obligation');
    return appendLockedAllocation(
      tx,
      clock,
      actor,
      payment,
      target,
      amountMinor,
      available,
      due,
    );
  });
}

export async function postPenalty(
  input: {
    rentChargeId: string;
    principalMinor: bigint;
    amountMinor: bigint;
    rate: string;
    policyVersion: string;
  },
  actor: Actor,
) {
  if (
    !/^(?:0(?:\.\d{1,8})?|1(?:\.0{1,8})?)$/.test(input.rate) ||
    !new Prisma.Decimal(input.rate).greaterThan(0)
  ) {
    throw new ValidationError('Invalid penalty rate snapshot');
  }
  if (!input.policyVersion.trim() || input.policyVersion.length > 100)
    throw new ValidationError('A policy version is required');
  return transact(async (tx, clock) => {
    const target = { rentChargeId: input.rentChargeId };
    await lockTargets(tx, [target]);
    if (entryAmount(input.principalMinor) > (await outstanding(tx, target)))
      conflict('Penalty principal exceeds unpaid rent');
    return writeLockedPenalty(tx, clock, input, actor, clock.effectiveDate);
  });
}

export async function writeLockedPenalty(
  tx: Tx,
  clock: Clock,
  input: {
    rentChargeId: string;
    principalMinor: bigint;
    amountMinor: bigint;
    rate: string;
    policyVersion: string;
  },
  actor: Actor,
  accrualDate: Date,
  evidence?: {
    assessmentKey: string;
    calculationFingerprint: string;
    calculationSnapshot: Prisma.InputJsonObject;
  },
) {
  const row = await tx.penaltyEntry.create({
    data: {
      ...input,
      ...(await fields(tx, clock, actor, 'PEN')),
      amountMinor: entryAmount(input.amountMinor),
      accrualDate,
      ...evidence,
    },
  });
  await audited(tx, actor, 'PenaltyEntry', row, 'PENALTY_POSTED', {
    amount: moneyString(row.amountMinor),
    rentChargeId: row.rentChargeId,
    ...(evidence ? { calculation: evidence.calculationSnapshot } : {}),
  });
  return row;
}

export async function adjust(
  target: Target,
  input: {
    direction: 'DEBIT' | 'CREDIT';
    amountMinor: bigint;
    reason: string;
    correctsId?: string;
  },
  actor: Actor,
) {
  return transact((tx, clock) =>
    adjustInTransaction(tx, clock, target, input, actor),
  );
}

export async function adjustInTransaction(
  tx: Tx,
  clock: Clock,
  target: Target,
  input: {
    direction: 'DEBIT' | 'CREDIT';
    amountMinor: bigint;
    reason: string;
    correctsId?: string;
  },
  actor: Actor,
  revalidate?: () => Promise<void>,
) {
  const reason = requiredReason(input.reason);
  entryAmount(input.amountMinor);
  await lockTargets(tx, [target]);
  await revalidate?.();
  if (input.correctsId) {
    const prior = await tx.financialAdjustment.findUnique({
      where: { id: input.correctsId },
    });
    if (!prior) throw new NotFoundError('Adjustment', input.correctsId);
    if (
      prior.rentChargeId !== (target.rentChargeId ?? null) ||
      prior.penaltyEntryId !== (target.penaltyEntryId ?? null) ||
      prior.direction === input.direction ||
      prior.amountMinor !== input.amountMinor
    )
      conflict('The counter-adjustment must exactly oppose the original entry');
  }
  const balance = await outstanding(tx, target);
  if (input.direction === 'CREDIT' && input.amountMinor > balance)
    conflict('Reverse excess allocations before posting this credit');
  const row = await tx.financialAdjustment.create({
    data: {
      ...(await fields(tx, clock, actor, 'ADJ')),
      ...target,
      direction: input.direction,
      amountMinor: input.amountMinor,
      reason,
      ...(input.correctsId ? { correctsId: input.correctsId } : {}),
    },
  });
  await audited(
    tx,
    actor,
    'FinancialAdjustment',
    row,
    'FINANCIAL_ADJUSTMENT_POSTED',
    {
      targetId: keyFor(target),
      direction: row.direction,
      amount: moneyString(row.amountMinor),
      reason,
    },
    { outstanding: moneyString(balance) },
  );
  return row;
}

async function counterAllocation(
  tx: Tx,
  clock: Clock,
  actor: Actor,
  row: {
    id: string;
    allocatedAmountMinor: bigint;
    reference: string;
  },
  reason: string,
  causedById?: string,
) {
  const prior = await tx.reversal.findUnique({
    where: { allocationId: row.id },
  });
  if (prior) return prior;
  const reversal = await tx.reversal.create({
    data: {
      ...(await fields(tx, clock, actor, 'REV')),
      allocationId: row.id,
      amountMinor: row.allocatedAmountMinor,
      kind: 'ALLOCATION',
      reason,
      ...(causedById ? { causedById } : {}),
    },
  });
  await audited(tx, actor, 'Reversal', reversal, 'ALLOCATION_REVERSED', {
    originalReference: row.reference,
    amount: moneyString(row.allocatedAmountMinor),
    reason,
  });
  return reversal;
}

export async function reverseAllocation(
  id: string,
  reason: string,
  actor: Actor,
) {
  return transact((tx, clock) =>
    reverseAllocationInTransaction(tx, clock, id, reason, actor),
  );
}

export async function reverseAllocationInTransaction(
  tx: Tx,
  clock: Clock,
  id: string,
  reason: string,
  actor: Actor,
  revalidate?: () => Promise<void>,
) {
  const note = requiredReason(reason);
  const row = await tx.paymentAllocation.findUnique({ where: { id } });
  if (!row) throw new NotFoundError('Allocation', id);
  await lockPayment(tx, row.paymentId);
  await lockTargets(tx, [targetOf(row)]);
  await revalidate?.();
  return counterAllocation(tx, clock, actor, row, note);
}

async function counterPayment(
  tx: Tx,
  clock: Clock,
  actor: Actor,
  payment: Payment,
  reason: string,
  kind: PaymentReversal['kind'],
  externalEvidenceId?: string,
  revalidate?: () => Promise<void>,
) {
  const prior = await tx.reversal.findUnique({
    where: { paymentId: payment.id },
  });
  if (prior) {
    if (
      prior.kind !== kind ||
      prior.externalEvidenceId !== (externalEvidenceId ?? null)
    )
      conflict('Payment already has a different reversal');
    return prior;
  }
  if (!payment.activeRecognition || payment.status !== 'CONFIRMED')
    conflict('Only a confirmed payment can be reversed');
  const allocations = await tx.paymentAllocation.findMany({
    where: { paymentId: payment.id, reversal: null },
    orderBy: { id: 'asc' },
  });
  await lockTargets(tx, allocations.map(targetOf));
  await revalidate?.();
  const reversal = await tx.reversal.create({
    data: {
      ...(await fields(tx, clock, actor, 'REV')),
      paymentId: payment.id,
      amountMinor: payment.amountMinor,
      kind,
      reason,
      ...(externalEvidenceId ? { externalEvidenceId } : {}),
    },
  });
  for (const row of allocations)
    await counterAllocation(tx, clock, actor, row, reason, reversal.id);
  await tx.payment.update({
    where: { id: payment.id },
    data: { status: 'REVERSED', activeRecognition: false },
  });
  await audited(
    tx,
    actor,
    'Reversal',
    reversal,
    'PAYMENT_REVERSED',
    {
      originalReference: payment.reference,
      kind,
      amount: moneyString(payment.amountMinor),
      reason,
    },
    { status: 'CONFIRMED' },
  );
  const receipt = await tx.receipt.findUnique({
    where: { paymentId: payment.id },
  });
  if (receipt) {
    const voidEvent = await tx.receiptVoid.create({
      data: {
        receiptId: receipt.id,
        reversalId: reversal.id,
        recordedAt: clock.recordedAt,
      },
    });
    await auditService.logInTransaction(tx, {
      requestId: actor.requestId,
      userId: actor.id,
      actorType: ActorType.USER,
      action: 'RECEIPT_VOIDED',
      entity: 'Receipt',
      entityId: receipt.id,
      newValues: {
        number: receipt.number,
        reversalReference: reversal.reference,
        voidId: voidEvent.id,
      },
    });
  }
  return reversal;
}

export async function reversePayment(
  id: string,
  reason: string,
  actor: Actor,
  evidence: PaymentReversal = { kind: 'INTERNAL' },
) {
  return transact((tx, clock) =>
    reversePaymentInTransaction(tx, clock, id, reason, actor, evidence),
  );
}

export async function reversePaymentInTransaction(
  tx: Tx,
  clock: Clock,
  id: string,
  reason: string,
  actor: Actor,
  evidence: PaymentReversal,
  revalidate?: () => Promise<void>,
) {
  const note = requiredReason(reason);
  const payment = await findPayment(tx, id);
  const external =
    evidence.kind === 'INTERNAL'
      ? null
      : await identity(tx, clock, evidence.evidenceCode);
  if (
    external &&
    (payment.method !== 'MPESA' ||
      external.id === payment.externalTransactionId)
  )
    conflict('Use separate verified M-Pesa evidence');
  for (const item of [payment.externalTransactionId, external?.id]
    .filter((x): x is string => Boolean(x))
    .sort())
    await lockIdentity(tx, item);
  if (
    external &&
    (external.quarantinedAt ||
      (await tx.payment.findFirst({
        where: { externalTransactionId: external.id },
        select: { id: true },
      })))
  ) {
    conflict('Evidence is already recorded as a payment or quarantined');
  }
  return counterPayment(
    tx,
    clock,
    actor,
    await lockPayment(tx, id),
    note,
    evidence.kind,
    external?.id,
    revalidate,
  );
}

export async function correctCapture(
  id: string,
  corrected: Capture,
  reason: string,
  actor: Actor,
  pendingOnlyKey?: string,
) {
  return transact((tx, clock) =>
    correctCaptureInTransaction(
      tx,
      clock,
      id,
      corrected,
      reason,
      actor,
      pendingOnlyKey,
    ),
  );
}

export async function correctCaptureInTransaction(
  tx: Tx,
  clock: Clock,
  id: string,
  corrected: Capture,
  reason: string,
  actor: Actor,
  pendingOnlyKey?: string,
  revalidate?: () => Promise<void>,
) {
  const note = requiredReason(reason);
  validateCapture(corrected, clock);
  const scope = `mpesa-replacement:${actor.id}`;
  const fingerprint = captureFingerprint(corrected, [id, note]);
  if (pendingOnlyKey !== undefined) {
    const replay = await replayCapture(tx, scope, pendingOnlyKey, fingerprint);
    if (replay) return replay;
  }
  const prior = await findPayment(tx, id);
  if (prior.method !== corrected.method)
    conflict('A correction must retain the payment method');
  const external = corrected.code
    ? await identity(tx, clock, corrected.code)
    : null;
  const correctedId = external?.id ?? null;
  const identities = [
    ...new Set(
      [prior.externalTransactionId, correctedId].filter(
        (x): x is string => x !== null,
      ),
    ),
  ].sort();
  for (const item of identities) await lockIdentity(tx, item);
  const original = await lockPayment(tx, id);
  if (
    pendingOnlyKey !== undefined &&
    !['PENDING_CONFIRMATION', 'REJECTED'].includes(original.status)
  )
    conflict('Only pending or rejected captures can be replaced here');
  if (
    await tx.payment.findUnique({
      where: { replacesPaymentId: id },
      select: { id: true },
    })
  )
    conflict('Payment capture already has a replacement');
  if (
    external &&
    (external.quarantinedAt ||
      (await tx.reversal.findUnique({
        where: { externalEvidenceId: external.id },
        select: { id: true },
      })) ||
      (correctedId !== original.externalTransactionId &&
        (await tx.payment.findFirst({
          where: { externalTransactionId: external.id },
          select: { id: true },
        }))))
  ) {
    conflict('The corrected external identity is already used or quarantined');
  }
  if (original.status === 'CONFIRMED')
    await counterPayment(
      tx,
      clock,
      actor,
      original,
      note,
      'INTERNAL',
      undefined,
      revalidate,
    );
  else if (original.status === 'PENDING_CONFIRMATION')
    await tx.payment.update({
      where: { id },
      data: { status: 'SUPERSEDED' },
    });
  else if (original.status !== 'REJECTED')
    conflict('The original capture cannot be replaced');
  if (
    original.externalTransactionId &&
    original.externalTransactionId !== correctedId
  ) {
    await tx.externalPaymentTransaction.update({
      where: { id: original.externalTransactionId },
      data: { quarantinedAt: clock.recordedAt },
    });
  }
  const replacement = await insertCapture(
    tx,
    clock,
    actor,
    corrected,
    correctedId,
    id,
  );
  await audited(
    tx,
    actor,
    'Payment',
    replacement,
    'PAYMENT_CAPTURE_CORRECTED',
    { originalReference: original.reference, reason: note },
  );
  if (pendingOnlyKey !== undefined)
    await tx.financialCaptureKey.create({
      data: {
        scope,
        key: pendingOnlyKey,
        fingerprint,
        paymentId: replacement.id,
        recordedAt: clock.recordedAt,
      },
    });
  return original.status === 'CONFIRMED'
    ? recognize(tx, clock, actor, replacement)
    : replacement;
}
