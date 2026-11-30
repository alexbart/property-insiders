import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { transact, type Tx } from '../finance/finance-posting';

export const grantFields = [
  'RENT_BILLED',
  'RENT_ADJUSTMENTS',
  'RENT_ALLOCATED',
  'RENT_OUTSTANDING',
  'RENT_OVERDUE',
] as const;
export const grantPolicy = 'M005-S1-V1';
type Field = (typeof grantFields)[number];
type Scope = { landlordId: string; propertyId: string };
type Requested = Scope & {
  userId: string;
  reportStart: string;
  reportEnd: string;
  fields: Field[];
  action: 'dashboard' | 'statements' | 'export';
};
export type GrantInput = Scope & {
  userId: string;
  identityRevision: number;
  episodeKey: string;
  reportStart: string;
  reportEnd: string;
  fields: Field[];
  dashboard: boolean;
  statements: boolean;
  export: boolean;
  expiresAt: string;
  evidenceReference: string;
  reason: string;
  replacesId?: string | undefined;
};
type Actor = { id: string; requestId: string };
type Reader = Pick<
  Tx,
  'landlord' | 'ownershipShare' | 'landlordFinancialGrant' | 'property'
>;

const asDate = (value: Date) => value.toISOString().slice(0, 10);
const next = (value: Date) => new Date(value.getTime() + 86400000);

export async function inspectGrantScope(db: Reader, scope: Scope, now: Date) {
  const day = new Date(nairobiDate(now));
  const [landlord, property, shares] = await Promise.all([
    db.landlord.findUnique({
      where: { id: scope.landlordId },
      select: {
        id: true,
        name: true,
        status: true,
        financialIdentityRevision: true,
        user: {
          select: {
            id: true,
            email: true,
            supabaseId: true,
            status: true,
            userRoles: {
              where: { role: { name: RoleName.LANDLORD } },
              select: { roleId: true },
            },
          },
        },
      },
    }),
    db.property.findUnique({
      where: { id: scope.propertyId },
      select: { financialOwnershipRevision: true },
    }),
    db.ownershipShare.findMany({
      where: { propertyId: scope.propertyId, startDate: { lte: day } },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const current = shares.filter(
    (share) => !share.endDate || share.endDate >= day,
  );
  const total = current.reduce(
    (sum, share) => sum.add(share.percentage),
    new Prisma.Decimal(0),
  );
  const currentOwner = current.find(
    (share) => share.landlordId === scope.landlordId,
  );
  const ambiguous =
    total.gt(100) ||
    current.some((share) => share.percentage.lte(0)) ||
    new Set(current.map((share) => share.landlordId)).size !== current.length;
  const episode: typeof shares = [];
  if (currentOwner && !ambiguous) {
    const history = shares.filter(
      (share) => share.landlordId === scope.landlordId,
    );
    for (const share of history) {
      const previous = episode.at(-1);
      if (
        previous &&
        (!previous.endDate || previous.endDate >= share.startDate)
      ) {
        episode.length = 0;
        break;
      }
      if (previous?.endDate && next(previous.endDate) < share.startDate)
        episode.length = 0;
      episode.push(share);
    }
  }
  const eligible =
    landlord?.status === 'ACTIVE' &&
    landlord.user?.status === 'ACTIVE' &&
    landlord.user.userRoles.length > 0 &&
    property &&
    episode.length > 0;
  const episodeKey = eligible
    ? createHash('sha256')
        .update(String(property.financialOwnershipRevision) + ':')
        .update(
          JSON.stringify(
            episode.map((row) => [
              row.id,
              asDate(row.startDate),
              row.endDate && asDate(row.endDate),
              row.percentage.toString(),
            ]),
          ),
        )
        .digest('hex')
    : null;
  return {
    landlord,
    episodeKey,
    episodeStart: episodeKey ? asDate(episode[0]!.startDate) : null,
    ownershipEndsOn: currentOwner?.endDate
      ? asDate(currentOwner.endDate)
      : null,
    businessDate: asDate(day),
    ambiguous: ambiguous || Boolean(currentOwner && episode.length === 0),
  };
}

export async function matchingFinancialGrant(
  db: Reader,
  requested: Requested,
  now: Date,
  grantId?: string,
) {
  const identity = await inspectGrantScope(db, requested, now);
  if (
    !identity.episodeKey ||
    !identity.episodeStart ||
    identity.landlord?.user?.id !== requested.userId ||
    requested.reportStart < identity.episodeStart ||
    requested.reportStart > requested.reportEnd ||
    requested.reportEnd > identity.businessDate ||
    (identity.ownershipEndsOn &&
      requested.reportEnd > identity.ownershipEndsOn) ||
    !requested.fields.length
  )
    return null;
  return db.landlordFinancialGrant.findFirst({
    where: {
      ...(grantId ? { id: grantId } : {}),
      landlordId: requested.landlordId,
      propertyId: requested.propertyId,
      userId: requested.userId,
      authIdentity: identity.landlord.user.supabaseId,
      identityRevision: identity.landlord.financialIdentityRevision,
      episodeKey: identity.episodeKey,
      policyVersion: grantPolicy,
      expiresAt: { gt: now },
      issuedAt: { lte: now },
      reportStart: { lte: new Date(requested.reportStart) },
      reportEnd: { gte: new Date(requested.reportEnd) },
      fields: { hasEvery: requested.fields },
      ...(requested.action === 'dashboard'
        ? { dashboard: true }
        : requested.action === 'export'
          ? { statements: true, export: true }
          : { statements: true }),
      events: { some: { kind: 'ISSUED' }, none: { kind: { not: 'ISSUED' } } },
    },
    orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
}

async function requirePermission(
  tx: Tx,
  actor: Actor,
  ...permissions: Permission[]
) {
  const access = await authorizationService.getUserPermissionsInTransaction(
    tx,
    actor.id,
  );
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !permissions.every((p) => access.permissions.includes(p))
  )
    throw new ForbiddenError();
}

async function event(
  tx: Tx,
  actor: Actor,
  grantId: string,
  kind: 'ISSUED' | 'SUSPENDED' | 'REVOKED' | 'SUPERSEDED',
  reason: string,
) {
  await tx.landlordFinancialGrantEvent.create({
    data: {
      id: randomUUID(),
      grantId,
      kind,
      actorId: actor.id,
      requestId: actor.requestId,
      reason,
    },
  });
  await auditService.logInTransaction(tx, {
    requestId: actor.requestId,
    userId: actor.id,
    action: 'LANDLORD_FINANCIAL_GRANT_' + kind,
    entity: 'LandlordFinancialGrant',
    entityId: grantId,
  });
}

async function lockGrant(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM landlord_financial_grants WHERE id=${id} FOR UPDATE`;
  if (!rows.length) throw new NotFoundError('Financial grant');
  return tx.landlordFinancialGrant.findUniqueOrThrow({
    where: { id },
    include: { events: { select: { kind: true } } },
  });
}
export async function issueGrant(input: GrantInput, actor: Actor) {
  return transact(async (tx, clock) => {
    await requirePermission(
      tx,
      actor,
      Permission.LANDLORD_GRANT_CREATE,
      ...(input.export ? [Permission.LANDLORD_GRANT_AUTHORISE_EXPORT] : []),
      ...(input.replacesId ? [Permission.LANDLORD_GRANT_REVOKE] : []),
    );
    const prior = input.replacesId
      ? await lockGrant(tx, input.replacesId)
      : null;
    if (
      prior &&
      (prior.landlordId !== input.landlordId ||
        prior.propertyId !== input.propertyId ||
        prior.events.some(
          (entry) => entry.kind === 'REVOKED' || entry.kind === 'SUPERSEDED',
        ))
    )
      throw new ConflictError('Grant cannot be superseded');
    await tx.$queryRaw`SELECT id FROM properties WHERE id=${input.propertyId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM landlords WHERE id=${input.landlordId} FOR SHARE`;
    const scope = await inspectGrantScope(tx, input, clock.recordedAt);
    if (
      !scope.episodeKey ||
      !scope.episodeStart ||
      scope.episodeKey !== input.episodeKey ||
      scope.landlord?.user?.id !== input.userId ||
      scope.landlord.financialIdentityRevision !== input.identityRevision
    )
      throw new ConflictError(
        'Verified identity or eligible ownership changed. Review the scope again',
      );
    if (
      actor.id === input.userId ||
      input.reportStart < scope.episodeStart ||
      input.reportEnd < input.reportStart ||
      (scope.ownershipEndsOn && input.reportEnd > scope.ownershipEndsOn) ||
      new Date(input.expiresAt) <= clock.recordedAt
    )
      throw new ValidationError(
        'Grant dates or approver are invalid for this ownership episode',
      );
    const {
      reason,
      reportStart,
      reportEnd,
      expiresAt,
      episodeKey,
      replacesId,
      ...data
    } = input;
    const grant = await tx.landlordFinancialGrant.create({
      data: {
        ...data,
        id: randomUUID(),
        episodeKey,
        episodeStart: new Date(scope.episodeStart),
        authIdentity: scope.landlord.user.supabaseId,
        policyVersion: grantPolicy,
        approvedById: actor.id,
        issuedAt: clock.recordedAt,
        reportStart: new Date(reportStart),
        reportEnd: new Date(reportEnd),
        expiresAt: new Date(expiresAt),
        ...(replacesId ? { replacesId } : {}),
      },
    });
    await event(tx, actor, grant.id, 'ISSUED', reason);
    if (prior) await event(tx, actor, prior.id, 'SUPERSEDED', reason);
    return grant.id;
  });
}
export async function stopGrant(
  id: string,
  kind: 'SUSPENDED' | 'REVOKED',
  reason: string,
  actor: Actor,
) {
  await transact(async (tx) => {
    await requirePermission(tx, actor, Permission.LANDLORD_GRANT_REVOKE);
    const grant = await lockGrant(tx, id);
    if (
      grant.events.some(
        (entry) =>
          entry.kind === kind ||
          entry.kind === 'REVOKED' ||
          entry.kind === 'SUPERSEDED',
      )
    )
      throw new ConflictError(
        'Grant already has a terminal or matching decision',
      );
    await event(tx, actor, id, kind, reason);
  });
}
export async function reviewGrantScope(scope: Scope) {
  const result = await inspectGrantScope(prisma, scope, new Date());
  const landlord = result.landlord;
  return {
    ...result,
    landlord: landlord
      ? {
          id: landlord.id,
          name: landlord.name,
          status: landlord.status,
          identityRevision: landlord.financialIdentityRevision,
          user: landlord.user
            ? {
                id: landlord.user.id,
                email: landlord.user.email,
                isActive: landlord.user.status === 'ACTIVE',
              }
            : null,
        }
      : null,
  };
}
