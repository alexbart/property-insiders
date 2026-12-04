import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { nairobiDate } from '@lib/yearly-reference';
import { env } from '@config/env';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { financialProjection } from './finance-read';
import { lockTargets, transact, writeLockedPenalty } from './finance-posting';
import { entryLimitMinor, moneyString } from './money';

const percent = 3n;
const rate = '0.' + String(percent).padStart(2, '0');
const graceDays = 30;
const policyVersion = 'simple-daily-gross-cap-v1';
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

function addDays(value: string, days: number) {
  const date = new Date(value + 'T00:00:00.000Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const calendar = (value: Date) => value.toISOString().slice(0, 10);
const dayEnd = (value: string) => new Date(value + 'T23:59:59.999+03:00');

export function penaltyPostingEnabled(databaseUrl = env.DATABASE_URL) {
  if (!databaseUrl) return false;
  const { hostname } = new URL(databaseUrl);
  return (
    (process.env['NODE_ENV'] === 'development' ||
      process.env['NODE_ENV'] === 'test') &&
    process.env['PENALTY_POSTING_ENABLED'] === 'true' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(hostname) &&
    !process.env['VERCEL'] &&
    !process.env['VERCEL_ENV']
  );
}

export function dailyPenalty(
  principal: bigint,
  original: bigint,
  grossAssessed: bigint,
) {
  const rounded = principal > 0n ? (principal * percent + 50n) / 100n : 0n;
  const headroom = grossAssessed < original ? original - grossAssessed : 0n;
  return { rounded, headroom, capped: rounded < headroom ? rounded : headroom };
}

type Client = Prisma.TransactionClient;
type Actor = { id: string; requestId: string };
type AssessmentInput = { accrualDate: string; fingerprint: string };

async function charge(client: Client, id: string) {
  const row = await client.rentCharge.findUnique({
    where: { id },
    include: {
      lease: {
        select: {
          id: true,
          reference: true,
          status: true,
          tenantId: true,
          tenant: {
            select: { reference: true, firstName: true, lastName: true },
          },
        },
      },
    },
  });
  if (!row || row.status !== 'POSTED' || !row.postedAt)
    throw new NotFoundError('Posted rent charge');
  return row;
}

async function rentBasis(
  client: Client,
  id: string,
  leaseId: string,
  businessDate: string,
  recordedThrough: Date,
) {
  const [row] = await client.$queryRaw<
    Array<{ outstanding: string; adjusted: string; applied: string }>
  >`
    ${financialProjection({ leaseId }, { businessDate, recordedThrough })}
    SELECT outstanding::text, adjusted::text, applied::text FROM obligation_balances
    WHERE id=${id} AND kind='RENT'
  `;
  return row
    ? {
        outstanding: BigInt(row.outstanding),
        adjusted: BigInt(row.adjusted),
        applied: BigInt(row.applied),
      }
    : null;
}

// A verified transaction time is evidence for review, never a substitute for a ledger allocation.
async function hasUnallocatedEvidence(
  client: Client,
  leaseId: string,
  tenantId: string,
  cutoff: Date,
) {
  const [result] = await client.$queryRaw<Array<{ found: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM payments p
      WHERE p.transaction_at <= ${cutoff.toISOString()}::timestamptz
        AND p.status IN ('PENDING_CONFIRMATION', 'CONFIRMED')
        AND (p.suggested_tenant_id=${tenantId} OR p.suggested_lease_id=${leaseId}
          OR EXISTS (
            SELECT 1 FROM payment_allocations h
            JOIN rent_charges c ON c.id=h.rent_charge_id
            JOIN leases l ON l.id=c.lease_id
            WHERE h.payment_id=p.id AND l.tenant_id=${tenantId}
              AND NOT EXISTS (SELECT 1 FROM financial_reversals r WHERE r.allocation_id=h.id)
          ))
        AND p.amount_minor > COALESCE((
          SELECT SUM(a.allocated_amount_minor - COALESCE(r.amount_minor,0))
          FROM payment_allocations a LEFT JOIN financial_reversals r ON r.allocation_id=a.id
          WHERE a.payment_id=p.id
        ),0)
    ) AS found
  `;
  return result?.found === true;
}

export async function previewPenalty(
  client: Client,
  id: string,
  requestedDate: string | undefined,
  now: Date,
) {
  const today = nairobiDate(now);
  const latestClosedDay = addDays(today, -1);
  const accrualDate = requestedDate ?? latestClosedDay;
  if (accrualDate > latestClosedDay)
    throw new ValidationError('Choose a completed Nairobi accrual date');
  const row = await charge(client, id);
  const cutoff = dayEnd(accrualDate);
  const dueDate = calendar(row.dueDate);
  const graceEnd = addDays(dueDate, graceDays);
  const [basis, current, gross, assessed, review, unallocated] =
    await Promise.all([
      rentBasis(client, id, row.leaseId, accrualDate, cutoff),
      rentBasis(client, id, row.leaseId, today, now),
      client.penaltyEntry.aggregate({
        where: { rentChargeId: id },
        _sum: { amountMinor: true },
      }),
      client.penaltyEntry.findUnique({
        where: {
          rentChargeId_accrualDate: {
            rentChargeId: id,
            accrualDate: new Date(accrualDate),
          },
        },
        select: { reference: true },
      }),
      client.paymentPerformanceReview.findFirst({
        where: {
          rentChargeId: id,
          effectiveDate: { lte: new Date(today) },
          recordedAt: { lte: now },
        },
        orderBy: [
          { effectiveDate: 'desc' },
          { recordedAt: 'desc' },
          { id: 'desc' },
        ],
        select: { status: true },
      }),
      hasUnallocatedEvidence(client, row.leaseId, row.lease.tenantId, cutoff),
    ]);
  const principal = basis?.outstanding ?? 0n;
  const grossAssessed = gross._sum.amountMinor ?? 0n;
  const amount = dailyPenalty(principal, row.amountMinor, grossAssessed);
  const warnings: string[] = [];
  if (accrualDate !== latestClosedDay) warnings.push('HISTORICAL_PREVIEW_ONLY');
  if (row.lease.status !== 'ACTIVE') warnings.push('LEASE_STATUS_REVIEW');
  if (review?.status === 'UNDER_REVIEW') warnings.push('ACTIVE_DISPUTE');
  if (unallocated) warnings.push('LINKED_PAYMENT_REQUIRES_REVIEW');
  const invalid = (value: typeof basis) =>
    value &&
    (value.outstanding < 0n ||
      value.outstanding > entryLimitMinor ||
      value.adjusted < 0n ||
      value.applied < 0n);
  if (invalid(basis) || invalid(current))
    warnings.push('UNRECONCILED_RENT_BALANCE');
  if (
    basis &&
    current &&
    (basis.outstanding !== current.outstanding ||
      basis.adjusted !== current.adjusted ||
      basis.applied !== current.applied)
  )
    warnings.push('BALANCE_CHANGED_AFTER_CUTOFF');

  const status = assessed
    ? 'ALREADY_ASSESSED'
    : !basis
      ? 'CHARGE_NOT_VISIBLE'
      : accrualDate <= graceEnd
        ? 'IN_GRACE'
        : invalid(basis) || invalid(current)
          ? 'REVIEW_REQUIRED'
          : principal === 0n || current?.outstanding === 0n
            ? 'SETTLED'
            : amount.headroom === 0n
              ? 'CAP_REACHED'
              : amount.rounded === 0n
                ? 'ROUNDS_TO_ZERO'
                : warnings.some(
                      (warning) => warning !== 'HISTORICAL_PREVIEW_ONLY',
                    )
                  ? 'REVIEW_REQUIRED'
                  : 'ELIGIBLE';

  const calculation = {
    rentChargeId: id,
    chargeReference: row.reference,
    leaseId: row.leaseId,
    leaseReference: row.lease.reference,
    tenantReference: row.lease.tenant.reference,
    tenantName: [row.lease.tenant.firstName, row.lease.tenant.lastName]
      .filter(Boolean)
      .join(' '),
    dueDate,
    graceEnd,
    accrualDate,
    recordedThrough: cutoff.toISOString(),
    rate,
    policyVersion,
    principal: moneyString(principal),
    adjustedRent: moneyString(basis?.adjusted ?? 0n),
    netRentAllocated: moneyString(basis?.applied ?? 0n),
    roundedDailyAssessment: moneyString(amount.rounded),
    originalRent: moneyString(row.amountMinor),
    grossAssessed: moneyString(grossAssessed),
    capHeadroom: moneyString(amount.headroom),
    proposedPenalty: moneyString(status === 'ELIGIBLE' ? amount.capped : 0n),
    assessedReference: assessed?.reference ?? null,
    status,
    warnings,
  };
  return {
    principal,
    proposed: status === 'ELIGIBLE' ? amount.capped : 0n,
    preview: {
      ...calculation,
      fingerprint: digest(calculation),
      postingEnabled: penaltyPostingEnabled(),
    },
  };
}

type PenaltyRow = {
  id: string;
  reference: string;
  rentChargeId: string;
  rate: Prisma.Decimal;
  principalMinor: bigint;
  amountMinor: bigint;
  accrualDate: Date;
  effectiveDate: Date;
  recordedAt: Date;
  policyVersion: string;
};
export function penaltyRecord(row: PenaltyRow) {
  return {
    id: row.id,
    reference: row.reference,
    rentChargeId: row.rentChargeId,
    rate: row.rate.toString(),
    policyVersion: row.policyVersion,
    principal: moneyString(row.principalMinor),
    amount: moneyString(row.amountMinor),
    accrualDate: calendar(row.accrualDate),
    effectiveDate: calendar(row.effectiveDate),
    recordedAt: row.recordedAt.toISOString(),
  };
}

export async function postPenaltyAssessment(
  id: string,
  input: AssessmentInput,
  key: string,
  actor: Actor,
) {
  if (!penaltyPostingEnabled())
    throw new ForbiddenError('Penalty posting is disabled in this deployment');
  const assessmentKey = digest([actor.id, key]);
  return transact(async (tx, clock) => {
    const access = await authorizationService.getUserPermissionsInTransaction(
      tx,
      actor.id,
    );
    if (
      !access.roles.includes(RoleName.ADMIN) ||
      !access.permissions.includes(Permission.PENALTY_POST)
    )
      throw new ForbiddenError(
        'Penalty posting requires administrator permission',
      );

    await lockTargets(tx, [{ rentChargeId: id }]);
    const previous = await tx.penaltyEntry.findUnique({
      where: { assessmentKey },
    });
    if (previous) {
      if (
        previous.rentChargeId !== id ||
        calendar(previous.accrualDate) !== input.accrualDate ||
        previous.calculationFingerprint !== input.fingerprint
      )
        throw new ConflictError(
          'Idempotency key already used for different penalty instructions',
        );
      return { assessment: penaltyRecord(previous), replayed: true };
    }

    if (input.accrualDate !== addDays(calendar(clock.effectiveDate), -1))
      throw new ConflictError(
        'Only the latest completed Nairobi day can be posted',
      );
    const { principal, proposed, preview } = await previewPenalty(
      tx,
      id,
      input.accrualDate,
      clock.recordedAt,
    );
    if (
      preview.fingerprint !== input.fingerprint ||
      preview.status !== 'ELIGIBLE' ||
      proposed === 0n
    )
      throw new ConflictError(
        'Penalty preview changed or is no longer eligible',
      );
    const entry = await writeLockedPenalty(
      tx,
      clock,
      {
        rentChargeId: id,
        principalMinor: principal,
        amountMinor: proposed,
        rate,
        policyVersion,
      },
      actor,
      new Date(input.accrualDate),
      {
        assessmentKey,
        calculationFingerprint: input.fingerprint,
        calculationSnapshot: preview,
      },
    );
    return { assessment: penaltyRecord(entry), replayed: false };
  });
}
