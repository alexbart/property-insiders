import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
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
import { transact } from './finance-posting';
import { garbageFeeUnits, garbageMonth, monthlyAmount, previewGarbageUnit } from './garbage-fee';

const router = Router();
const route = '/finance/garbage-fee';
const month = z.string().regex(/^[2-9]\d{3}-(0[1-9]|1[0-2])$/);
const id = z.string().min(1).max(64);
const login = asyncHandler(authenticate);
const selection = z.object({ propertyId: id, month }).strict();

async function authorise(req: Request, configure = false) {
  const { roles, permissions } = await authorizationService.getUserPermissions(
    req.user!.id,
  );
  if (
    !roles.includes(RoleName.ADMIN) ||
    !permissions.includes(Permission.BILLING_PREVIEW) ||
    (configure && !permissions.includes(Permission.PROPERTY_UPDATE))
  ) {
    throw new ForbiddenError(
      'Garbage fee preview requires administrator permission',
    );
  }
}

router.get(
  route + '/properties',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req);
    const properties = await prisma.property.findMany({
      where: { classification: 'RESIDENTIAL' },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        reference: true,
        garbageFeeOptIn: { select: { startMonth: true } },
      },
    });
    res.set('Cache-Control', 'private, no-store').json({
      properties: properties.map(({ garbageFeeOptIn, ...property }) => ({
        ...property,
        garbageFeeStartMonth: garbageFeeOptIn?.startMonth ?? null,
      })),
    });
  }),
);

router.put(
  route + '/opt-in',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req, true);
    const { propertyId, month: startMonth } = selection.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM properties WHERE id = ${propertyId} FOR UPDATE`;
      const property = await tx.property.findFirst({
        where: { id: propertyId, classification: 'RESIDENTIAL' },
        select: { garbageFeeOptIn: { select: { startMonth: true } } },
      });
      if (!property)
        throw new NotFoundError('Residential property', propertyId);
      if (property.garbageFeeOptIn?.startMonth === startMonth)
        return { startMonth };
      if (property.garbageFeeOptIn?.startMonth)
        throw new ConflictError('This property is already opted in');
      if (startMonth < nairobiDate().slice(0, 7))
        throw new ValidationError('Choose the current month or a future month');
      const update = await tx.garbageFeeOptIn.createMany({
        data: [{ propertyId, startMonth }],
        skipDuplicates: true,
      });
      if (!update.count) {
        const current = await tx.garbageFeeOptIn.findUnique({
          where: { propertyId },
        });
        if (current?.startMonth === startMonth) return { startMonth };
        throw new ConflictError(
          'Property opt-in changed; refresh and try again',
        );
      }
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: req.user!.id,
        actorType: ActorType.USER,
        action: 'GARBAGE_FEE_PREVIEW_OPTED_IN',
        entity: 'Property',
        entityId: propertyId,
        newValues: { startMonth },
      });
      return { startMonth };
    });
    res.set('Cache-Control', 'private, no-store').json(result);
  }),
);

type Scope = z.infer<typeof selection>;
type Tx = Prisma.TransactionClient;
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const reviewInput = selection.extend({ fingerprint });
const approvalEnabled = () =>
  process.env['GARBAGE_FEE_APPROVAL_UAT_ENABLED'] === 'true' &&
  (process.env['VITE_HOSTED_UAT'] === 'true' ||
    (['development', 'test'].includes(process.env['NODE_ENV'] ?? '') &&
      process.env['UAT_MODE'] === 'true' && !process.env['VERCEL']));

async function calculatePreview(tx: Tx, { propertyId, month: selectedMonth }: Scope) {
  const { first, next, monthDays } = garbageMonth(selectedMonth);
  const property = await tx.property.findFirst({
    where: { id: propertyId, classification: 'RESIDENTIAL' },
    select: { garbageFeeOptIn: { select: { startMonth: true } } },
  });
  if (!property) throw new NotFoundError('Residential property', propertyId);
  if (
    !property.garbageFeeOptIn?.startMonth ||
    selectedMonth < property.garbageFeeOptIn?.startMonth
  ) {
    throw new ValidationError('The property has not opted in for this month');
  }

  const occupancy: Prisma.LeaseWhereInput = {
    status: { in: ['ACTIVE', 'EXPIRED', 'TERMINATED'] },
    startDate: { lt: next },
    OR: [
      { actualEndDate: { gte: first } },
      {
        actualEndDate: null,
        OR: [
          { endDate: null },
          { endDate: { gte: first } },
          { status: 'TERMINATED' },
        ],
      },
    ],
  };
  const units = await tx.unit.findMany({
    where: {
      propertyId,
      OR: [{ createdAt: { lt: next } }, { leases: { some: occupancy } }],
    },
    orderBy: [{ reference: 'asc' }, { id: 'asc' }],
    take: 1001,
    select: { id: true, reference: true },
  });
  if (units.length > 1000)
    throw new ValidationError(
      'The selected property exceeds the 1,000-unit preview limit',
    );
  const leases = await tx.lease.findMany({
    where: {
      unitId: { in: units.map((unit) => unit.id) },
      ...occupancy,
    },
    take: 5001,
    orderBy: { id: 'asc' },
    select: {
      id: true,
      tenantId: true,
      unitId: true,
      reference: true,
      startDate: true,
      moveInDate: true,
      endDate: true,
      actualEndDate: true,
      status: true,
    },
  });
  if (leases.length > 5000)
    throw new ValidationError(
      'The selected property exceeds the 5,000-lease preview limit',
    );
  const byUnit = new Map<string, typeof leases>();
  for (const lease of leases) {
    const group = byUnit.get(lease.unitId) ?? [];
    group.push(lease);
    byUnit.set(lease.unitId, group);
  }
  // Compare effective dates, never property order. Keep other properties' data
  // out of the snapshot.
  const relatedTenants = [...new Set(leases.map((lease) => lease.tenantId))];
  const otherLeases = await tx.lease.findMany({
    where: {
      ...occupancy,
      // Include first-day replacements on related units so both properties
      // agree on which tenants actually occupied a day in the month.
      AND: [
        { OR: [{ moveInDate: null }, { moveInDate: { lt: next } }] },
        { OR: [
          { tenantId: { in: relatedTenants } },
          {
            OR: [{ moveInDate: first }, { moveInDate: null, startDate: first }],
            unit: { leases: { some: {
              ...occupancy,
              tenantId: { in: relatedTenants },
              AND: [{ OR: [{ actualEndDate: first }, { actualEndDate: null, endDate: first }] }],
            } } },
          },
        ] },
      ],
      unit: { property: {
        id: { not: propertyId },
        classification: 'RESIDENTIAL',
        garbageFeeOptIn: { startMonth: { lte: selectedMonth } },
      } },
    },
    select: {
      tenantId: true, unitId: true, startDate: true, moveInDate: true,
      actualEndDate: true, endDate: true,
    },
    take: 5001,
  });
  if (otherLeases.length > 5000)
    throw new ValidationError('Too many related leases to check for transfers');

  const billed = garbageFeeUnits(selectedMonth, [...leases, ...otherLeases]);
  const snapshot = {
    policyVersion: 'flat-200-per-concurrent-unit-month-v6',
    propertyId,
    month: selectedMonth,
    monthDays,
    monthlyAmount,
    optInMonth: property.garbageFeeOptIn.startMonth,
    occupancy: leases.map(({ startDate, moveInDate, endDate, actualEndDate, ...lease }) => ({
      ...lease,
      startDate: startDate.toISOString(),
      moveInDate: moveInDate?.toISOString() ?? null,
      endDate: endDate?.toISOString() ?? null,
      actualEndDate: actualEndDate?.toISOString() ?? null,
    })),
    rows: units.map((unit) => ({
      unitId: unit.id,
      unitReference: unit.reference,
      ...previewGarbageUnit(
        selectedMonth,
        (byUnit.get(unit.id) ?? []).map((lease) => ({
          tenantId: lease.tenantId,
          reference: lease.reference,
          start: lease.moveInDate ?? lease.startDate,
          end: lease.actualEndDate ?? lease.endDate,
          invalid:
            (lease.status === 'TERMINATED' && !lease.actualEndDate) ||
            (lease.status === 'EXPIRED' &&
              !lease.actualEndDate &&
              !lease.endDate),
        })),
        new Set((byUnit.get(unit.id) ?? [])
          .filter(({ tenantId }) => billed.get(tenantId)?.has(unit.id) === false)
          .map(({ tenantId }) => tenantId)),
      ),
    })),
  };
  return {
    snapshot,
    fingerprint: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
  };
}

const proposalSelect = { id: true, preparedBy: true, approvedBy: true } satisfies Prisma.GarbageFeeProposalSelect;

function reviewState(proposal: { id: string; preparedBy: string; approvedBy: string | null } | null, actorId: string) {
  return proposal ? {
    id: proposal.id,
    status: proposal.approvedBy ? 'APPROVED' : 'PENDING',
    canApprove: proposal.preparedBy !== actorId && !proposal.approvedBy,
  } : null;
}

function canPrepare(snapshot: Awaited<ReturnType<typeof calculatePreview>>['snapshot'], now: Date) {
  return snapshot.month < nairobiDate(now).slice(0, 7) &&
    snapshot.rows.every((row) => !row.reviewReason) &&
    snapshot.rows.some((row) => row.allocations.some((item) => item.estimate === monthlyAmount));
}

router.get(
  route + '/preview',
  login,
  asyncHandler(async (req, res) => {
    await authorise(req);
    const scope = selection.parse(req.query);
    const now = new Date();
    const enabled = approvalEnabled();
    const result = await prisma.$transaction(async (tx) => {
      const { snapshot, fingerprint } = await calculatePreview(tx, scope);
      const proposal = enabled ? await tx.garbageFeeProposal.findUnique({
        where: { propertyId_month_fingerprint: { ...scope, fingerprint } },
        select: proposalSelect,
      }) : null;
      return {
        month: snapshot.month,
        monthDays: snapshot.monthDays,
        monthlyAmount: snapshot.monthlyAmount,
        rows: snapshot.rows,
        fingerprint,
        calculatedAt: now.toISOString(),
        provisional: scope.month >= nairobiDate(now).slice(0, 7),
        approvalEnabled: enabled,
        canPrepare: enabled && canPrepare(snapshot, now),
        proposal: reviewState(proposal, req.user!.id),
      };
    }, { isolationLevel: 'RepeatableRead' });
    res.set('Cache-Control', 'private, no-store').json(result);
  }),
);

async function review(req: Request, approve: boolean) {
  if (!approvalEnabled()) throw new ForbiddenError('Garbage fee approval is available only in UAT');
  const { fingerprint, ...scope } = reviewInput.parse(req.body);
  const actorId = req.user!.id;
  return transact(async (tx, clock) => {
    await tx.$queryRaw`SELECT id FROM properties WHERE id = ${scope.propertyId} FOR UPDATE`;
    const access = await authorizationService.getUserPermissionsInTransaction(tx, actorId);
    if (!access.roles.includes(RoleName.ADMIN) ||
        !access.permissions.includes(Permission.BILLING_PREVIEW) ||
        !access.permissions.includes(Permission.BILLING_GENERATE)) throw new ForbiddenError();

    const current = await calculatePreview(tx, scope);
    if (fingerprint !== current.fingerprint) {
      throw new ConflictError('The preview changed. Refresh it before preparing or approving.');
    }
    if (!canPrepare(current.snapshot, clock.recordedAt)) {
      throw new ValidationError('Review requires a closed month, a tenant estimate and no unresolved occupancy rows');
    }

    const where = { propertyId_month_fingerprint: { ...scope, fingerprint } };
    const existing = await tx.garbageFeeProposal.findUnique({ where, select: proposalSelect });
    if (approve && !existing) throw new NotFoundError('Garbage fee proposal');
    if (approve && existing?.preparedBy === actorId) {
      throw new ForbiddenError('A different administrator must approve the proposal');
    }
    if (existing && (!approve || existing.approvedBy)) return reviewState(existing, actorId);

    const proposal = existing
      ? await tx.garbageFeeProposal.update({
          where: { id: existing.id },
          data: { approvedBy: actorId, approvedAt: clock.recordedAt },
          select: proposalSelect,
        })
      : await tx.garbageFeeProposal.create({
          data: { ...scope, fingerprint, snapshot: current.snapshot, preparedBy: actorId, preparedAt: clock.recordedAt },
          select: proposalSelect,
        });
    await auditService.logInTransaction(tx, {
      requestId: req.id,
      userId: actorId,
      actorType: ActorType.USER,
      action: approve ? 'GARBAGE_FEE_PROPOSAL_APPROVED' : 'GARBAGE_FEE_PROPOSAL_PREPARED',
      entity: 'GarbageFeeProposal',
      entityId: proposal.id,
      newValues: { ...scope, fingerprint },
    });
    return reviewState(proposal, actorId);
  });
}

router.post(route + '/proposals', login, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await review(req, false));
}));

router.post(route + '/proposals/approve', login, asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await review(req, true));
}));

export const garbageFeeRouter = router;
