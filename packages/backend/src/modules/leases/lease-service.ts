import type { Prisma, UnitStatus } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { nairobiDate, yearlyReference } from '@lib/yearly-reference';
import {
  AppError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import {
  draft,
  type Contract,
  type DocumentMetadata,
  type Draft,
  type DraftPatch,
  type LeaseQuery,
} from './lease-schemas';

type Tx = Prisma.TransactionClient;
export type Actor = { id: string; requestId: string };
type LeaseRecord = Prisma.LeaseGetPayload<{ include: typeof relations }>;
const relations = {
  tenant: {
    select: {
      id: true,
      reference: true,
      firstName: true,
      lastName: true,
      email: true,
      phoneNumber: true,
    },
  },
  unit: {
    include: {
      property: { select: { id: true, name: true, status: true } },
      building: { select: { id: true, name: true, status: true } },
    },
  },
} as const;
const committed = ['ACTIVE', 'SCHEDULED'] as const;
const today = () => new Date(nairobiDate());
const isConflict = (error: unknown): error is AppError =>
  error instanceof AppError && error.code === 'CONFLICT';
const calendar = (date: Date | null) =>
  date?.toISOString().slice(0, 10) ?? null;

function present(row: LeaseRecord, staff: boolean) {
  const {
    unit,
    tenant,
    createdBy,
    updatedBy,
    notes,
    terms,
    terminationReason,
    cancellationReason,
    ...lease
  } = row;
  return {
    ...lease,
    startDate: calendar(lease.startDate),
    endDate: calendar(lease.endDate),
    actualEndDate: calendar(lease.actualEndDate),
    moveInDate: calendar(lease.moveInDate),
    signedDate: calendar(lease.signedDate),
    monthlyRent: lease.monthlyRent.toFixed(2),
    depositAmount: lease.depositAmount.toFixed(2),
    tenantId: staff ? lease.tenantId : undefined,
    tenant: staff ? tenant : undefined,
    notes: staff ? notes : undefined,
    terms: staff ? terms : undefined,
    createdBy: staff ? createdBy : undefined,
    updatedBy: staff ? updatedBy : undefined,
    terminationReason: staff ? terminationReason : undefined,
    cancellationReason: staff ? cancellationReason : undefined,
    unit: {
      id: unit.id,
      reference: unit.reference,
      status: unit.status,
      property: unit.property,
      building: unit.building,
    },
  };
}

export interface ReadScope {
  where: Prisma.LeaseWhereInput;
  staff: boolean;
}

export async function listLeases(query: LeaseQuery, scope: ReadScope) {
  const {
    propertyId,
    buildingId,
    unitId,
    tenantId,
    leaseType,
    status,
    from,
    to,
    expiringSoon,
    search,
    sort,
    page,
    limit,
  } = query;
  if (from && to && from > to)
    throw new ValidationError('The date range is reversed');
  const cutoff = today();
  const until = new Date(cutoff.getTime() + 30 * 86400000);
  const filters: Prisma.LeaseWhereInput[] = [scope.where];
  if (propertyId) filters.push({ unit: { propertyId } });
  if (buildingId) filters.push({ unit: { buildingId } });
  if (unitId) filters.push({ unitId });
  if (tenantId) filters.push({ tenantId });
  if (leaseType) filters.push({ leaseType });
  if (status) filters.push({ status });
  if (to) filters.push({ startDate: { lte: to } });
  if (from)
    filters.push({ OR: [{ endDate: null }, { endDate: { gte: from } }] });
  if (expiringSoon === 'true')
    filters.push({ status: 'ACTIVE', endDate: { gte: cutoff, lte: until } });
  if (search)
    filters.push({
      OR: [
        { reference: { contains: search, mode: 'insensitive' } },
        { unit: { reference: { contains: search, mode: 'insensitive' } } },
        ...(scope.staff
          ? [
              {
                tenant: {
                  firstName: { contains: search, mode: 'insensitive' as const },
                },
              },
              {
                tenant: {
                  lastName: { contains: search, mode: 'insensitive' as const },
                },
              },
            ]
          : []),
      ],
    });
  const where = { AND: filters };
  const orderBy: Prisma.LeaseOrderByWithRelationInput =
    sort === 'start'
      ? { startDate: 'asc' }
      : sort === 'end'
        ? { endDate: 'asc' }
        : { createdAt: 'desc' };
  const [rows, total] = await prisma.$transaction([
    prisma.lease.findMany({
      where,
      include: relations,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [orderBy, { id: 'desc' }],
    }),
    prisma.lease.count({ where }),
  ]);
  return {
    leases: rows.map((row) => present(row, scope.staff)),
    total,
    page,
    limit,
  };
}

export async function scopedLease(leaseId: string, scope: ReadScope) {
  const row = await prisma.lease.findFirst({
    where: { AND: [{ id: leaseId }, scope.where] },
    include: relations,
  });
  if (!row) throw new NotFoundError('Lease', leaseId);
  return present(row, scope.staff);
}

async function event(
  tx: Tx,
  actor: Actor,
  entity: string,
  entityId: string,
  action: string,
  oldValues?: Record<string, unknown>,
  newValues?: Record<string, unknown>
) {
  await auditService.logInTransaction(tx, {
    actorType: ActorType.USER,
    userId: actor.id,
    requestId: actor.requestId,
    entity,
    entityId,
    action,
    ...(oldValues ? { oldValues } : {}),
    ...(newValues ? { newValues } : {}),
  });
}

async function lockLease(tx: Tx, leaseId: string) {
  await tx.$queryRaw`SELECT id FROM leases WHERE id = ${leaseId} FOR UPDATE`;
  const lease = await tx.lease.findUnique({
    where: { id: leaseId },
    include: relations,
  });
  if (!lease) throw new NotFoundError('Lease', leaseId);
  return lease;
}

async function lockUnit(tx: Tx, unitId: string) {
  await tx.$queryRaw`SELECT id FROM units WHERE id = ${unitId} FOR UPDATE`;
  const unit = await tx.unit.findUnique({
    where: { id: unitId },
    include: { property: true, building: true },
  });
  if (!unit) throw new NotFoundError('Unit', unitId);
  return unit;
}

async function requireEligible(
  tx: Tx,
  tenantId: string,
  unit: Awaited<ReturnType<typeof lockUnit>>
) {
  await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`;
  const tenant = await tx.tenant.findUnique({
    where: { id: tenantId },
    select: { status: true },
  });
  if (!tenant) throw new NotFoundError('Tenant', tenantId);
  if (unit.buildingId && unit.building?.propertyId !== unit.propertyId) {
    throw new ConflictError('The unit and building belong to different properties');
  }
  if (tenant.status !== 'ACTIVE')
    throw new ConflictError('Tenant must be active');
  if (
    unit.property.status === 'ARCHIVED' ||
    unit.building?.status === 'ARCHIVED' ||
    unit.status === 'ARCHIVED' ||
    unit.status === 'INACTIVE' ||
    unit.status === 'UNDER_MAINTENANCE'
  ) {
    throw new ConflictError(
      'The property, building, or unit is unavailable for leasing'
    );
  }
}

function overlap(
  unitId: string,
  startDate: Date,
  endDate: Date | null,
  except?: string
): Prisma.LeaseWhereInput {
  return {
    unitId,
    status: { in: [...committed] },
    ...(except ? { id: { not: except } } : {}),
    ...(endDate ? { startDate: { lte: endDate } } : {}),
    OR: [{ endDate: null }, { endDate: { gte: startDate } }],
  };
}

async function checkAvailability(
  tx: Tx,
  unit: Awaited<ReturnType<typeof lockUnit>>,
  startDate: Date,
  endDate: Date | null,
  except?: string,
  continuation?: string
) {
  if (endDate && startDate > endDate)
    throw new ValidationError('The end date precedes the start date');
  if (
    await tx.lease.findFirst({
      where: overlap(unit.id, startDate, endDate, except),
      select: { id: true },
    })
  ) {
    throw new ConflictError(
      'The unit already has a committed lease overlapping these dates'
    );
  }
  if (
    unit.property.status === 'ARCHIVED' ||
    unit.building?.status === 'ARCHIVED' ||
    ['ARCHIVED', 'INACTIVE', 'UNDER_MAINTENANCE'].includes(unit.status)
  ) {
    throw new ConflictError('The unit is unavailable for leasing');
  }
  if (
    unit.status === 'OCCUPIED' &&
    !(await tx.lease.findFirst({
      where: { unitId: unit.id, status: 'ACTIVE' },
      select: { id: true },
    }))
  ) {
    throw new ConflictError('Legacy occupied unit requires reconciliation');
  }
  if (
    startDate <= today() &&
    !['AVAILABLE', 'RESERVED'].includes(unit.status)
  ) {
    if (continuation && unit.status === 'PENDING_VACATION') {
      const prior = await tx.lease.findFirst({
        where: { unitId: unit.id, activatedAt: { not: null } },
        orderBy: [{ activatedAt: 'desc' }, { id: 'desc' }],
        select: { id: true, status: true, endDate: true },
      });
      if (
        prior?.id === continuation &&
        prior.status === 'EXPIRED' &&
        prior.endDate &&
        startDate.getTime() === prior.endDate.getTime() + 86400000
      )
        return;
    }
    throw new ConflictError(
      'The unit is awaiting occupancy or handover confirmation'
    );
  }
}

export async function unitAvailability(
  unitId: string,
  startDate: Date,
  endDate: Date | null,
  leaseId?: string,
  previousLeaseId?: string
) {
  return prisma.$transaction(async (tx) => {
    const unit = await lockUnit(tx, unitId);
    try {
      if (endDate && endDate < today())
        throw new ConflictError('The contractual period already ended');
      await checkAvailability(
        tx,
        unit,
        startDate,
        endDate,
        leaseId,
        previousLeaseId
      );
      return { available: true, reason: null };
    } catch (err) {
      if (!isConflict(err)) throw err;
      return { available: false, reason: err.message };
    }
  });
}

async function unitStatus(
  tx: Tx,
  actor: Actor,
  unit: { id: string; status: UnitStatus },
  status: UnitStatus
) {
  if (unit.status === status) return;
  await tx.unit.update({
    where: { id: unit.id },
    data: { status, updatedBy: actor.id },
  });
  await event(
    tx,
    actor,
    'Unit',
    unit.id,
    'LEASE_UNIT_STATUS_CHANGED',
    { status: unit.status },
    { status }
  );
}

const termsSnapshot = (lease: LeaseRecord) => ({
  status: lease.status,
  startDate: calendar(lease.startDate),
  endDate: calendar(lease.endDate),
  actualEndDate: calendar(lease.actualEndDate),
  leaseType: lease.leaseType,
  moveInDate: calendar(lease.moveInDate),
  signedDate: calendar(lease.signedDate),
  monthlyRent: lease.monthlyRent.toFixed(2),
  depositAmount: lease.depositAmount.toFixed(2),
  rentDueDay: lease.rentDueDay,
});

async function insert(
  tx: Tx,
  data: Draft,
  actor: Actor,
  previousLeaseId?: string
) {
  const year = Number(nairobiDate().slice(0, 4));
  const reference = await yearlyReference('LSE', year, (key) =>
    tx.leaseReferenceCounter.upsert({
      where: { year: key },
      create: { year: key, value: 1 },
      update: { value: { increment: 1 } },
    })
  );
  return tx.lease.create({
    data: {
      ...data,
      reference,
      createdBy: actor.id,
      updatedBy: actor.id,
      ...(previousLeaseId ? { previousLeaseId } : {}),
    },
    include: relations,
  });
}

export async function saveDraft(data: Draft, actor: Actor) {
  return prisma.$transaction((tx) => saveDraftInTransaction(tx, data, actor));
}

export async function saveDraftInTransaction(tx: Tx, data: Draft, actor: Actor) {
  await requireEligible(tx, data.tenantId, await lockUnit(tx, data.unitId));
  const lease = await insert(tx, data, actor);
  await event(
    tx,
    actor,
    'Lease',
    lease.id,
    'LEASE_CREATED',
    undefined,
    termsSnapshot(lease)
  );
  return present(lease, true);
}

export async function editDraft(
  leaseId: string,
  patch: DraftPatch,
  actor: Actor
) {
  return prisma.$transaction(async (tx) => {
    const existing = await lockLease(tx, leaseId);
    if (existing.status !== 'DRAFT')
      throw new ConflictError('Only a draft can be edited');
    const data = draft.parse({
      ...present(existing, true),
      ...patch,
      startDate: calendar(patch.startDate ?? existing.startDate),
      endDate: calendar(
        patch.endDate === undefined ? existing.endDate : patch.endDate
      ),
      moveInDate: calendar(
        patch.moveInDate === undefined ? existing.moveInDate : patch.moveInDate
      ),
      signedDate: calendar(
        patch.signedDate === undefined ? existing.signedDate : patch.signedDate
      ),
    });
    if (existing.previousLeaseId) {
      if (
        existing.tenantId !== data.tenantId ||
        existing.unitId !== data.unitId
      ) {
        throw new ConflictError(
          'A renewal must retain the previous tenant and unit'
        );
      }
      await checkSuccessorPeriod(tx, existing.previousLeaseId, data.startDate);
    }
    await requireEligible(tx, data.tenantId, await lockUnit(tx, data.unitId));
    const lease = await tx.lease.update({
      where: { id: leaseId },
      data: { ...data, updatedBy: actor.id },
      include: relations,
    });
    await event(
      tx,
      actor,
      'Lease',
      lease.id,
      'LEASE_DRAFT_UPDATED',
      termsSnapshot(existing),
      termsSnapshot(lease)
    );
    return present(lease, true);
  });
}

async function checkSuccessorPeriod(
  tx: Tx,
  previousLeaseId: string,
  startDate: Date
) {
  const previous = await tx.lease.findUniqueOrThrow({
    where: { id: previousLeaseId },
  });
  const end = previous.actualEndDate ?? previous.endDate;
  if (!end || end >= startDate)
    throw new ConflictError(
      'A renewal must start after the previous lease ends'
    );
}

export async function renew(leaseId: string, data: Contract, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const previous = await lockLease(tx, leaseId);
    if (!['ACTIVE', 'EXPIRED', 'TERMINATED'].includes(previous.status))
      throw new ConflictError('This lease cannot be renewed');
    const existing = await tx.lease.findUnique({
      where: { previousLeaseId: leaseId },
    });
    if (existing)
      throw new ConflictError('A successor already exists for this lease');
    await checkSuccessorPeriod(tx, previous.id, data.startDate);
    await requireEligible(
      tx,
      previous.tenantId,
      await lockUnit(tx, previous.unitId)
    );
    const successor = await insert(
      tx,
      { ...data, tenantId: previous.tenantId, unitId: previous.unitId },
      actor,
      leaseId
    );
    await event(tx, actor, 'Lease', previous.id, 'LEASE_RENEWED', undefined, {
      successorId: successor.id,
    });
    await event(
      tx,
      actor,
      'Lease',
      successor.id,
      'LEASE_CREATED',
      undefined,
      termsSnapshot(successor)
    );
    return present(successor, true);
  });
}

export async function activate(leaseId: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const lease = await lockLease(tx, leaseId);
    if (lease.status === 'ACTIVE') return present(lease, true);
    if (lease.status !== 'DRAFT' && lease.status !== 'SCHEDULED')
      throw new ConflictError(
        'Only draft or scheduled leases can be committed'
      );
    const now = today();
    if (lease.endDate && lease.endDate < now)
      throw new ConflictError('The contractual period already ended');
    if (lease.previousLeaseId)
      await checkSuccessorPeriod(tx, lease.previousLeaseId, lease.startDate);
    const status = lease.startDate > now ? 'SCHEDULED' : 'ACTIVE';
    if (lease.status === status) return present(lease, true);
    const unit = await lockUnit(tx, lease.unitId);
    await requireEligible(tx, lease.tenantId, unit);
    await checkAvailability(
      tx,
      unit,
      lease.startDate,
      lease.endDate,
      lease.id,
      lease.previousLeaseId ?? undefined
    );
    const updated = await tx.lease.update({
      where: { id: lease.id },
      include: relations,
      data: {
        status,
        updatedBy: actor.id,
        ...(status === 'ACTIVE' ? { activatedAt: new Date() } : {}),
      },
    });
    if (status === 'ACTIVE') await unitStatus(tx, actor, unit, 'OCCUPIED');
    if (status === 'SCHEDULED' && unit.status === 'AVAILABLE')
      await unitStatus(tx, actor, unit, 'RESERVED');
    await event(
      tx,
      actor,
      'Lease',
      lease.id,
      status === 'ACTIVE' ? 'LEASE_ACTIVATED' : 'LEASE_SCHEDULED',
      termsSnapshot(lease),
      termsSnapshot(updated)
    );
    return present(
      {
        ...updated,
        unit: {
          ...updated.unit,
          status:
            status === 'ACTIVE'
              ? 'OCCUPIED'
              : unit.status === 'AVAILABLE'
                ? 'RESERVED'
                : unit.status,
        },
      },
      true
    );
  });
}

export async function endLease(
  leaseId: string,
  status: 'TERMINATED' | 'CANCELLED' | 'EXPIRED',
  actor: Actor,
  reason?: string
) {
  return prisma.$transaction(async (tx) => {
    const lease = await lockLease(tx, leaseId);
    if (lease.status === status) return present(lease, true);
    if (
      status === 'CANCELLED'
        ? !['DRAFT', 'SCHEDULED'].includes(lease.status)
        : lease.status !== 'ACTIVE'
    ) {
      throw new ConflictError('This lifecycle transition is not allowed');
    }
    const now = today();
    if (status === 'EXPIRED' && (!lease.endDate || lease.endDate >= now))
      throw new ConflictError('Contractual end date has not passed');
    const unit = await lockUnit(tx, lease.unitId);
    const newLease = await tx.lease.update({
      where: { id: leaseId },
      include: relations,
      data: {
        status,
        updatedBy: actor.id,
        ...(status === 'CANCELLED'
          ? { cancellationReason: reason ?? null }
          : status === 'TERMINATED'
            ? {
                actualEndDate: now,
                terminatedAt: new Date(),
                terminationReason: reason ?? null,
              }
            : {}),
      },
    });
    if (status !== 'CANCELLED')
      await unitStatus(tx, actor, unit, 'PENDING_VACATION');
    else if (
      lease.status === 'SCHEDULED' &&
      unit.status === 'RESERVED' &&
      !(await tx.lease.findFirst({
        where: { unitId: unit.id, status: 'SCHEDULED' },
        select: { id: true },
      }))
    )
      await unitStatus(tx, actor, unit, 'AVAILABLE');
    await event(
      tx,
      actor,
      'Lease',
      leaseId,
      `LEASE_${status}`,
      termsSnapshot(lease),
      termsSnapshot(newLease)
    );
    const freshUnit = await tx.unit.findUniqueOrThrow({
      where: { id: unit.id },
      select: { status: true },
    });
    return present(
      { ...newLease, unit: { ...newLease.unit, status: freshUnit.status } },
      true
    );
  });
}

export async function handover(
  unitId: string,
  step: 'vacated' | 'ready',
  actor: Actor
) {
  return prisma.$transaction(async (tx) => {
    const unit = await lockUnit(tx, unitId);
    const expected =
      step === 'vacated' ? 'PENDING_VACATION' : 'PENDING_INSPECTION';
    if (unit.status !== expected)
      throw new ConflictError('Unit is not at this handover stage');
    const scheduled = await tx.lease.findFirst({
      where: { unitId, status: 'SCHEDULED' },
      select: { id: true },
    });
    const status =
      step === 'vacated'
        ? 'PENDING_INSPECTION'
        : scheduled
          ? 'RESERVED'
          : 'AVAILABLE';
    await unitStatus(tx, actor, unit, status);
    await event(
      tx,
      actor,
      'Unit',
      unitId,
      'LEASE_HANDOVER_CONFIRMED',
      { status: expected },
      { status }
    );
    return { id: unitId, status };
  });
}

export async function processLifecycle(actor: Actor) {
  const now = today();
  const expiring = await prisma.lease.findMany({
    where: { status: 'ACTIVE', endDate: { lt: now } },
    orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
    take: 50,
    select: { id: true, status: true },
  });
  const scheduled = await prisma.lease.findMany({
    where: { status: 'SCHEDULED', startDate: { lte: now } },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    take: 50,
    select: { id: true, status: true },
  });
  const results = [];
  for (const row of [...expiring, ...scheduled]) {
    try {
      const result =
        row.status === 'ACTIVE'
          ? await endLease(row.id, 'EXPIRED', actor)
          : await activate(row.id, actor);
      results.push({ id: row.id, status: result.status });
    } catch (err) {
      if (!isConflict(err)) throw err;
      results.push({ id: row.id, blocked: err.message });
    }
  }
  return { results, batchLimit: 100 };
}

const documentProjection = {
  id: true,
  leaseId: true,
  documentType: true,
  fileName: true,
  contentType: true,
  sizeBytes: true,
  uploadedBy: true,
  createdAt: true,
} as const;
export async function documents(leaseId: string, scope: ReadScope) {
  await scopedLease(leaseId, scope);
  return prisma.leaseDocument.findMany({
    where: { leaseId },
    select: documentProjection,
    orderBy: { createdAt: 'desc' },
  });
}
export async function mutateDocument(
  leaseId: string,
  action: { data: DocumentMetadata } | { documentId: string },
  actor: Actor
) {
  return prisma.$transaction(async (tx) => {
    await lockLease(tx, leaseId);
    if ('data' in action) {
      const doc = await tx.leaseDocument.create({
        data: { ...action.data, leaseId, uploadedBy: actor.id },
        select: documentProjection,
      });
      await event(
        tx,
        actor,
        'Lease',
        leaseId,
        'LEASE_DOCUMENT_REGISTERED',
        undefined,
        { documentId: doc.id }
      );
      return doc;
    }
    const result = await tx.leaseDocument.deleteMany({
      where: { id: action.documentId, leaseId },
    });
    if (!result.count)
      throw new NotFoundError('Lease document', action.documentId);
    await event(tx, actor, 'Lease', leaseId, 'LEASE_DOCUMENT_REMOVED', {
      documentId: action.documentId,
    });
    return null;
  });
}

export async function leaseAudit(leaseId: string, scope: ReadScope) {
  await scopedLease(leaseId, scope);
  return prisma.auditLog.findMany({
    where: { entity: 'Lease', entityId: leaseId },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true,
      action: true,
      userId: true,
      createdAt: true,
      requestId: true,
    },
  });
}

export async function legacyOccupied() {
  return prisma.unit.findMany({
    where: { status: 'OCCUPIED', leases: { none: { status: 'ACTIVE' } } },
    select: { id: true, propertyId: true, buildingId: true, reference: true },
    orderBy: { id: 'asc' },
  });
}
