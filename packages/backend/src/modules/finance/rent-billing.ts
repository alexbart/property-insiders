import { createHash } from 'node:crypto';
import { Prisma, type Lease } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { billingMonth, calculateRent, calendar } from './billing-calculation';
import {
  isTransactionConflict,
  lockRentLease,
  postLockedRent,
  RentBillingAuditError,
  RentOverlapError,
  transact,
} from './finance-posting';
import { moneyString, parseMoney } from './money';

export type Selection = {
  month: string;
  propertyId?: string | undefined;
  buildingId?: string | undefined;
  leaseIds?: string[] | undefined;
};
export type BillingActor = { id: string | null; requestId: string };
type Tx = Prisma.TransactionClient;
type Calculation = Awaited<ReturnType<typeof assess>>;
function digest(value: unknown) {
  const canonical = JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([left], [right]) =>
            left.localeCompare(right),
          ),
        )
      : item,
  );
  return createHash('sha256').update(canonical).digest('hex');
}
const batchSize = 10;

const retryableReasons = [
  'DATABASE_CONCURRENCY',
  'AUDIT_FAILED',
  'UNEXPECTED_POSTING_ERROR',
  'POSTING_FAILED',
];

function requirePostingMonth(month: string, today: string) {
  const current = today.slice(0, 7);
  if (month < current)
    throw new ForbiddenError('Historical rent recovery is disabled');
  if (month > current)
    throw new ValidationError('Select the current billing month');
}

function postingDiagnostic(error: unknown) {
  if (error instanceof RentBillingAuditError) return 'AUDIT_FAILED';
  if (error instanceof ForbiddenError || error instanceof NotFoundError)
    return 'SCOPE_CHANGED';
  if (isTransactionConflict(error)) return 'DATABASE_CONCURRENCY';
  if (error instanceof RentOverlapError) return 'RENT_OVERLAP';
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2004' || error.code === 'P2010')
  ) {
    const detail = error.meta?.['database_error'];
    if (
      error.meta?.['code'] === '23P01' ||
      (typeof detail === 'string' &&
        (detail.includes('rent_charge_unit_overlap') ||
          detail.includes('Posted legacy rent overlaps')))
    )
      return 'RENT_OVERLAP';
  }
  return 'UNEXPECTED_POSTING_ERROR';
}

async function verifyProductionScope(tx: Tx, selection: Selection) {
  const environment = process.env['VERCEL_ENV'] ?? process.env['NODE_ENV'];
  if (environment !== 'production') return;
  const first = process.env['RENT_BILLING_FIRST_MONTH'] ?? '';
  const property = process.env['RENT_BILLING_PROPERTY_ID'];
  if (
    !/^[2-9]\d{3}-(0[1-9]|1[0-2])$/.test(first) ||
    !property ||
    selection.month < first ||
    (selection.propertyId
      ? selection.propertyId !== property
      : !selection.leaseIds ||
        (await tx.lease.count({
          where: {
            id: { in: selection.leaseIds },
            unit: { propertyId: property },
          },
        })) !== new Set(selection.leaseIds).size)
  ) {
    throw new ForbiddenError(
      'Production billing requires an approved month and property scope',
    );
  }
}

function scopeWhere(selection: Selection): Prisma.LeaseWhereInput {
  return {
    ...(selection.leaseIds ? { id: { in: selection.leaseIds } } : {}),
    unit: {
      ...(selection.propertyId ? { propertyId: selection.propertyId } : {}),
      ...(selection.buildingId ? { buildingId: selection.buildingId } : {}),
    },
  };
}

function selectionWhere(selection: Selection): Prisma.LeaseWhereInput {
  const { first, last } = billingMonth(selection.month);
  return {
    ...scopeWhere(selection),
    ...(selection.leaseIds
      ? {}
      : {
          startDate: { lte: new Date(last) },
          OR: [
            { actualEndDate: { gte: new Date(first) } },
            {
              actualEndDate: null,
              OR: [{ endDate: null }, { endDate: { gte: new Date(first) } }],
            },
          ],
        }),
  };
}

async function assess(
  tx: Tx,
  lease: Lease,
  selection: Selection,
  today: string,
) {
  const calculated = calculateRent(lease, selection.month, today);
  if (calculated.status !== 'ELIGIBLE') return calculated;
  const existing = await tx.rentCharge.findFirst({
    where: {
      lease: { unitId: lease.unitId },
      status: 'POSTED',
      periodStart: { lte: new Date(calculated.periodEnd) },
      periodEnd: { gte: new Date(calculated.periodStart) },
    },
    orderBy: { id: 'asc' },
    select: {
      leaseId: true,
      reference: true,
      periodStart: true,
      periodEnd: true,
    },
  });
  if (!existing) return calculated;
  if (
    existing.leaseId === lease.id &&
    calendar(existing.periodStart) === calculated.periodStart &&
    calendar(existing.periodEnd) === calculated.periodEnd
  )
    return {
      status: 'SKIPPED',
      reason: 'ALREADY_BILLED',
      chargeReference: existing.reference,
    } as const;
  return {
    status: 'REVIEW',
    reason: 'OVERLAPPING_POSTED_CHARGE',
    chargeReference: existing.reference,
  } as const;
}

export async function previewBilling(
  selection: Selection,
  today = nairobiDate(),
  tx: Tx = prisma,
) {
  const leases = await tx.lease.findMany({
    where: selectionWhere(selection),
    orderBy: { id: 'asc' },
    take: 201,
    include: {
      unit: { include: { property: true, building: true } },
      tenant: { select: { firstName: true, lastName: true } },
    },
  });
  if (leases.length > 200)
    throw new ValidationError(
      'Select a smaller portfolio or filter by property or building',
    );
  if (selection.leaseIds && leases.length !== new Set(selection.leaseIds).size)
    throw new NotFoundError('Selected lease');
  const rows = await Promise.all(
    leases.map(async (lease) => ({
      leaseId: lease.id,
      reference: lease.reference,
      unit: lease.unit.reference,
      property: lease.unit.property.name,
      building: lease.unit.building?.name ?? null,
      tenant: [lease.tenant.firstName, lease.tenant.lastName].join(' '),
      calculation: await assess(tx, lease, selection, today),
    })),
  );
  const eligible = rows.filter((row) => row.calculation.status === 'ELIGIBLE');
  const total = eligible.reduce(
    (sum, { calculation }) =>
      sum +
      (calculation.status === 'ELIGIBLE' ? parseMoney(calculation.amount) : 0n),
    0n,
  );
  return {
    rows,
    eligible: eligible.length,
    alreadyBilled: rows.filter(
      ({ calculation }) =>
        calculation.status === 'SKIPPED' &&
        calculation.reason === 'ALREADY_BILLED',
    ).length,
    review: rows.filter(({ calculation }) => calculation.status === 'REVIEW')
      .length,
    skipped: rows.length - eligible.length,
    total: moneyString(total),
    fingerprint: digest([
      selection,
      rows.map(({ leaseId, calculation }) => [leaseId, calculation]),
    ]),
  };
}

async function billingAudit(
  tx: Tx,
  actor: BillingActor,
  id: string,
  action: string,
  values: Record<string, unknown>,
) {
  await auditService.logInTransaction(tx, {
    actorType: actor.id === null ? ActorType.SYSTEM : ActorType.USER,
    ...(actor.id === null
      ? { metadata: { systemActor: 'rent-billing' } }
      : { userId: actor.id }),
    requestId: actor.requestId,
    entity: 'RentBillingRun',
    entityId: id,
    action,
    newValues: values,
  });
}

export async function createBillingRun(
  selection: Selection,
  actor: BillingActor,
  key: string,
  fingerprint: string | null,
) {
  const trigger =
    actor.id === null
      ? 'SCHEDULED'
      : selection.leaseIds?.length === 1
        ? 'MANUAL_SINGLE'
        : 'MANUAL_BULK';
  const requestKey = digest([actor.id, key]);
  return transact(async (tx, clock) => {
    const today = calendar(clock.effectiveDate);
    requirePostingMonth(selection.month, today);
    await verifyProductionScope(tx, selection);
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${requestKey},0))`;
    const previous = await tx.rentBillingRun.findUnique({
      where: { requestKey },
    });
    if (previous) {
      if (
        fingerprint !== null &&
        (previous.fingerprint !== fingerprint ||
          digest(previous.selection) !== digest(selection))
      )
        throw new ConflictError(
          'The request key belongs to another billing selection',
        );
      return previous;
    }
    const preview = await previewBilling(selection, today, tx);
    if (fingerprint !== null && fingerprint !== preview.fingerprint)
      throw new ConflictError(
        'Billing preview is stale. Preview the selection again.',
      );
    const run = await tx.rentBillingRun.create({
      data: {
        month: selection.month,
        requesterId: actor.id,
        trigger,
        requestKey,
        fingerprint: preview.fingerprint,
        selection: selection as Prisma.InputJsonObject,
        items: {
          create: preview.rows.map(({ leaseId, calculation }) => ({
            leaseId,
            calculation,
            status: calculation.status === 'ELIGIBLE' ? 'PENDING' : 'SKIPPED',
            ...(calculation.status === 'ELIGIBLE'
              ? {}
              : {
                  reason: calculation.reason,
                  processedAt: clock.recordedAt,
                  processedRequestId: actor.requestId,
                }),
          })),
        },
      },
    });
    await billingAudit(tx, actor, run.id, 'RENT_BILLING_RUN_CREATED', {
      trigger,
      month: run.month,
      eligible: preview.eligible,
    });
    return run;
  });
}

export async function advanceBillingRun(
  id: string,
  actor: BillingActor,
  retry = false,
) {
  const run = await prisma.rentBillingRun.findUnique({ where: { id } });
  if (!run || (actor.id === null) !== (run.trigger === 'SCHEDULED'))
    throw new NotFoundError('Billing run');
  const selection = run.selection as Selection;
  requirePostingMonth(selection.month, nairobiDate());
  await verifyProductionScope(prisma, selection);
  if (retry)
    await transact(async (tx) => {
      const reset = await tx.rentBillingRunItem.updateMany({
        where: {
          runId: id,
          status: 'FAILED',
          reason: { in: retryableReasons },
          attempts: { lt: 5 },
        },
        data: { status: 'PENDING', reason: null },
      });
      if (reset.count) {
        await tx.rentBillingRun.update({
          where: { id },
          data: { completedAt: null },
        });
        await billingAudit(tx, actor, id, 'RENT_BILLING_RETRY', {
          reset: reset.count,
        });
      }
    });
  const pending = await prisma.rentBillingRunItem.findMany({
    where: { runId: id, status: 'PENDING' },
    orderBy: { id: 'asc' },
    take: batchSize,
    select: { id: true },
  });
  for (const { id: itemId } of pending) {
    try {
      await transact(async (tx, clock) => {
        const locked = await tx.$queryRaw<
          Array<{ id: string }>
        >`SELECT id FROM rent_billing_run_items WHERE id = ${itemId} AND status = 'PENDING' FOR UPDATE SKIP LOCKED`;
        if (!locked.length) return;
        if (actor.id !== null) {
          const access =
            await authorizationService.getUserPermissionsInTransaction(
              tx,
              actor.id,
            );
          const permission = retry
            ? Permission.BILLING_RETRY
            : run.trigger === 'MANUAL_SINGLE'
              ? Permission.BILLING_GENERATE
              : Permission.BILLING_BULK_GENERATE;
          if (
            !access.roles.includes(RoleName.ADMIN) ||
            !access.permissions.includes(permission)
          )
            throw new ForbiddenError('Billing permission changed');
        }
        const item = await tx.rentBillingRunItem.findUniqueOrThrow({
          where: { id: itemId },
        });
        const lease = await lockRentLease(tx, item.leaseId);
        await verifyProductionScope(tx, selection);
        const inSelection = await tx.lease.count({
          where: { AND: [{ id: lease.id }, scopeWhere(selection)] },
        });
        const today = calendar(clock.effectiveDate);
        const next = await assess(tx, lease, selection, today);
        const saved = item.calculation as Calculation;
        let outcome: { status: string; reason: string } | undefined;
        if (!inSelection)
          outcome = { status: 'FAILED', reason: 'SCOPE_CHANGED' };
        else if (next.status !== 'ELIGIBLE' && next.reason === 'ALREADY_BILLED')
          outcome = { status: 'SKIPPED', reason: next.reason };
        else if (
          next.status !== 'ELIGIBLE' &&
          next.reason === 'OVERLAPPING_POSTED_CHARGE'
        )
          outcome = { status: 'FAILED', reason: 'RENT_OVERLAP' };
        else if (
          next.status !== 'ELIGIBLE' &&
          next.reason === 'HISTORICAL_RECOVERY_DISABLED'
        )
          outcome = { status: 'FAILED', reason: next.reason };
        else if (digest(next) !== digest(saved))
          outcome = { status: 'FAILED', reason: 'CONTRACT_TERMS_CHANGED' };
        const update = {
          attempts: { increment: 1 },
          processedAt: clock.recordedAt,
          processedRequestId: actor.requestId,
        };
        if (outcome) {
          await tx.rentBillingRunItem.update({
            where: { id: itemId },
            data: { ...update, ...outcome },
          });
          return;
        }
        if (next.status !== 'ELIGIBLE') return;
        const charge = await postLockedRent(
          tx,
          clock,
          lease,
          {
            leaseId: lease.id,
            periodStart: next.periodStart,
            periodEnd: next.periodEnd,
            dueDate: next.dueDate,
            amountMinor: parseMoney(next.amount),
          },
          actor.id
            ? { id: actor.id, requestId: actor.requestId }
            : { id: null, requestId: actor.requestId },
          { ...next, billingRunId: id },
        );
        await tx.rentBillingRunItem.update({
          where: { id: itemId },
          data: { ...update, status: 'GENERATED', chargeId: charge.id },
        });
      });
    } catch (error) {
      await prisma.rentBillingRunItem.updateMany({
        where: { id: itemId, status: 'PENDING' },
        data: {
          status: 'FAILED',
          reason: postingDiagnostic(error),
          attempts: { increment: 1 },
          processedAt: new Date(),
          processedRequestId: actor.requestId,
        },
      });
    }
  }
  await transact(async (tx, clock) => {
    const unfinished = await tx.rentBillingRunItem.count({
      where: { runId: id, status: 'PENDING' },
    });
    if (unfinished) return;
    const updated = await tx.rentBillingRun.updateMany({
      where: { id, completedAt: null },
      data: { completedAt: clock.recordedAt },
    });
    if (updated.count) {
      const failures = await tx.rentBillingRunItem.count({
        where: { runId: id, status: 'FAILED' },
      });
      await billingAudit(tx, actor, id, 'RENT_BILLING_RUN_COMPLETED', {
        failures,
      });
    }
  });
  return billingRunSummary(id);
}

export async function billingRunSummary(id: string) {
  const run = await prisma.rentBillingRun.findUnique({ where: { id } });
  if (!run) throw new NotFoundError('Billing run');
  const groups = await prisma.rentBillingRunItem.groupBy({
    by: ['status'],
    where: { runId: id },
    _count: true,
  });
  const counts = Object.fromEntries(
    groups.map(({ status, _count }) => [status, _count]),
  );
  const [total] = await prisma.$queryRaw<Array<{ amount: string }>>`
    SELECT coalesce(sum(c.amount_minor),0)::text AS amount
    FROM rent_billing_run_items i JOIN rent_charges c ON c.id=i.charge_id WHERE i.run_id=${id}`;
  return {
    id,
    month: run.month,
    trigger: run.trigger,
    requesterId: run.requesterId,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    counts,
    status:
      run.completedAt === null
        ? 'RUNNING'
        : counts['FAILED']
          ? 'COMPLETED_WITH_ERRORS'
          : 'COMPLETED',
    total: moneyString(total?.amount ?? '0'),
  };
}
