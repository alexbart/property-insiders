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
import {
  authorizationService,
  type UserPermissions,
} from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { transact, type Tx } from './finance-posting';
import {
  collectionCounts,
  collectionFilters,
  collectionPage,
  collectionsQuery,
} from './rent-collections-read';

export const rentCollectionsRouter = Router();
const base = '/rent-collections';
const id = z.string().min(1).max(64);
const day = z.string().date();
const month = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const view = z.enum(['ALL', 'MINE', 'FOLLOW_UPS']);
const listQuery = z.object({
  view: view.default('ALL'),
  month: month.optional(),
  propertyId: id.optional(),
  status: z.enum(collectionFilters).default('ALL'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
const staffRoles = [
  RoleName.PROPERTY_MANAGER,
  RoleName.OPERATIONS_OFFICER,
  RoleName.AGENT,
  RoleName.FINANCE_OFFICER,
  RoleName.CARETAKER,
];

rentCollectionsRouter.use(
  base,
  (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (process.env['RENT_COLLECTIONS_ENABLED'] !== 'true') {
      next(new NotFoundError('Rent collections'));
      return;
    }
    next();
  },
  asyncHandler(authenticate),
);

function canRead(access: UserPermissions) {
  return (
    access.permissions.includes(Permission.RENT_COLLECTIONS_READ) &&
    (access.roles.includes(RoleName.ADMIN) ||
      access.roles.includes(RoleName.FINANCE_OFFICER))
  );
}

function canAssign(access: UserPermissions) {
  return (
    access.roles.includes(RoleName.ADMIN) &&
    access.permissions.includes(Permission.RENT_FOLLOW_UP_ASSIGN)
  );
}

function canWork(access: UserPermissions) {
  return (
    access.roles.some((role) => staffRoles.includes(role)) &&
    access.permissions.includes(Permission.RENT_FOLLOW_UP_OWN)
  );
}

function getAccess(req: Request) {
  return authorizationService.getUserPermissions(req.user!.id);
}

rentCollectionsRouter.get(
  base,
  asyncHandler(async (req, res) => {
    const input = listQuery.parse(req.query);
    const access = await getAccess(req);
    if (!(input.view === 'MINE' ? canWork(access) : canRead(access)))
      throw new ForbiddenError();
    const now = new Date();
    const currentMonth = nairobiDate(now).slice(0, 7);
    if (input.month && input.month > currentMonth)
      throw new ValidationError('Choose the current or an earlier month');

    const scope = {
      propertyId: input.propertyId,
      month: input.month ?? (input.view === 'ALL' ? currentMonth : undefined),
      followUps: input.view !== 'ALL',
      assigneeId: input.view === 'MINE' ? access.userId : undefined,
    };
    res.json(await collectionPage(scope, now, input.status, input.page, 25));
  }),
);

rentCollectionsRouter.get(
  base + '/notifications',
  asyncHandler(async (req, res) => {
    const access = await getAccess(req);
    if (!canRead(access) && !canWork(access)) throw new ForbiddenError();
    const now = new Date();
    const month = nairobiDate(now).slice(0, 7);
    const [portfolio, mine] = await Promise.all([
      canRead(access) ? collectionCounts({ month }, now) : null,
      canWork(access)
        ? collectionCounts({ assigneeId: access.userId }, now)
        : null,
    ]);
    res.json({
      month,
      outstanding: portfolio?.outstanding ?? 0,
      overdue: portfolio?.overdue ?? 0,
      recent: portfolio?.recent ?? 0,
      assigned: mine?.overdue ?? 0,
    });
  }),
);

rentCollectionsRouter.get(
  base + '/assignees',
  asyncHandler(async (req, res) => {
    if (!canAssign(await getAccess(req))) throw new ForbiddenError();
    const rows = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        userRoles: { some: { role: { name: { in: staffRoles } } } },
      },
      select: { id: true, fullName: true, email: true },
      orderBy: [{ fullName: 'asc' }, { email: 'asc' }],
    });
    res.json({ rows });
  }),
);

async function requireAssignee(tx: Tx, assigneeId: string) {
  const [user, access] = await Promise.all([
    tx.user.findUnique({
      where: { id: assigneeId },
      select: { status: true, email: true, fullName: true },
    }),
    authorizationService.getUserPermissionsInTransaction(tx, assigneeId),
  ]);
  if (user?.status !== 'ACTIVE' || !canWork(access))
    throw new ValidationError('Choose an active employee');
  return user.fullName ?? user.email;
}

async function eligibleCharges(tx: Tx, chargeIds: string[], instant: Date) {
  const charges = await tx.$queryRaw<Array<{ chargeId: string }>>`
    ${collectionsQuery({ chargeIds }, instant)}
    SELECT "chargeId" FROM collection_rows WHERE overdue
  `;
  if (charges.length !== chargeIds.length) {
    throw new ConflictError(
      'A selected charge is no longer eligible. Refresh the list and review the balances.',
    );
  }
}

const assignment = z.object({ assigneeId: id, deadline: day });
const batch = assignment
  .extend({ chargeIds: z.array(id).min(1).max(100) })
  .strict();
const singleChange = z.discriminatedUnion('kind', [
  assignment
    .extend({
      kind: z.literal('REASSIGNED'),
      revision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('CONTACT_RECORDED'),
      revision: z.number().int().nonnegative(),
      outcome: z.enum(['CONTACTED', 'PROMISED', 'DISPUTED']),
      promisedOn: day.optional(),
      note: z.string().trim().min(1).max(1000),
    })
    .strict(),
]);

async function recordEvent(
  tx: Tx,
  req: Request,
  chargeId: string,
  kind: string,
  details: Prisma.InputJsonObject,
) {
  await tx.rentFollowUpEvent.create({
    data: { chargeId, actorId: req.user!.id, kind, details },
  });
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    actorType: ActorType.USER,
    userId: req.user!.id,
    action: 'RENT_FOLLOW_UP_' + kind,
    entity: 'RentFollowUp',
    entityId: chargeId,
  });
}

rentCollectionsRouter.post(
  base + '/follow-ups/batch',
  asyncHandler(async (req, res) => {
    if (!canAssign(await getAccess(req))) throw new ForbiddenError();
    const { chargeIds, assigneeId, deadline } = batch.parse(req.body);
    const ids = [...new Set(chargeIds)].sort();
    const result = await transact(async (tx, clock) => {
      if (
        !canAssign(
          await authorizationService.getUserPermissionsInTransaction(
            tx,
            req.user!.id,
          ),
        )
      ) {
        throw new ForbiddenError();
      }
      if (deadline < nairobiDate(clock.recordedAt))
        throw new ValidationError('Use today or a future deadline');
      const assigneeName = await requireAssignee(tx, assigneeId);
      await eligibleCharges(tx, ids, clock.recordedAt);
      const created = await tx.$queryRaw<Array<{ charge_id: string }>>`
      INSERT INTO rent_follow_ups (charge_id, assignee_id, deadline, assigned_at)
      SELECT charge_id, ${assigneeId}, ${deadline}::date, ${clock.recordedAt}
      FROM unnest(${ids}::text[]) AS selected(charge_id)
      ORDER BY charge_id
      ON CONFLICT (charge_id) DO NOTHING RETURNING charge_id
    `;
      if (created.length > 0) {
        await tx.rentFollowUpEvent.createMany({
          data: created.map(({ charge_id }) => ({
            chargeId: charge_id,
            actorId: req.user!.id,
            kind: 'ASSIGNED',
            details: { assigneeId, assigneeName, deadline },
          })),
        });
        await auditService.logInTransaction(tx, {
          requestId: req.id,
          actorType: ActorType.USER,
          userId: req.user!.id,
          action: 'RENT_FOLLOW_UP_BATCH_ASSIGNED',
          entity: 'RentFollowUp',
          newValues: {
            assigneeId,
            deadline,
            chargeIds: created.map((row) => row.charge_id),
          },
        });
      }
      return {
        assigned: created.length,
        alreadyAssigned: ids.length - created.length,
      };
    });
    res.status(201).json(result);
  }),
);

function readTaskWhere(access: UserPermissions, chargeId: string) {
  if (canRead(access)) return { chargeId };
  if (canWork(access)) return { chargeId, assigneeId: access.userId };
  throw new ForbiddenError();
}

rentCollectionsRouter.get(
  base + '/follow-ups/:chargeId/history',
  asyncHandler(async (req, res) => {
    const chargeId = id.parse(req.params['chargeId']);
    const access = await getAccess(req);
    const task = await prisma.rentFollowUp.findFirst({
      where: readTaskWhere(access, chargeId),
      select: {
        events: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 100,
          select: {
            id: true,
            createdAt: true,
            kind: true,
            details: true,
            actor: { select: { fullName: true, email: true } },
          },
        },
      },
    });
    if (!task) throw new NotFoundError('Follow-up');
    res.json({ rows: task.events });
  }),
);

rentCollectionsRouter.patch(
  base + '/follow-ups/:chargeId',
  asyncHandler(async (req, res) => {
    const chargeId = id.parse(req.params['chargeId']);
    const input = singleChange.parse(req.body);
    await transact(async (tx, clock) => {
      const access = await authorizationService.getUserPermissionsInTransaction(
        tx,
        req.user!.id,
      );
      const reassigning = input.kind === 'REASSIGNED';
      if (!(reassigning ? canAssign(access) : canWork(access)))
        throw new ForbiddenError();
      const where = reassigning
        ? { chargeId }
        : { chargeId, assigneeId: access.userId };
      const task = await tx.rentFollowUp.findFirst({ where });
      if (!task) throw new NotFoundError('Follow-up');
      if (task.revision !== input.revision)
        throw new ConflictError(
          'This assignment changed. Refresh it before saving.',
        );
      await eligibleCharges(tx, [chargeId], clock.recordedAt);

      const today = nairobiDate(clock.recordedAt);
      if (input.kind === 'REASSIGNED') {
        if (input.deadline < today)
          throw new ValidationError('Use today or a future deadline');
        const assigneeName = await requireAssignee(tx, input.assigneeId);
        await tx.rentFollowUp.update({
          where: { chargeId },
          data: {
            assigneeId: input.assigneeId,
            deadline: new Date(input.deadline),
            assignedAt: clock.recordedAt,
            revision: { increment: 1 },
          },
        });
        await recordEvent(tx, req, chargeId, input.kind, {
          previousAssigneeId: task.assigneeId,
          assigneeId: input.assigneeId,
          assigneeName,
          deadline: input.deadline,
        });
      } else {
        const promisedOn = input.promisedOn;
        if (
          input.outcome === 'PROMISED'
            ? !promisedOn || promisedOn < today
            : Boolean(promisedOn)
        ) {
          throw new ValidationError(
            'Enter a current or future promise date only for a promise to pay',
          );
        }
        await tx.rentFollowUp.update({
          where: { chargeId },
          data: {
            outcome: input.outcome,
            promisedOn: promisedOn ? new Date(promisedOn) : null,
            revision: { increment: 1 },
          },
        });
        await recordEvent(tx, req, chargeId, input.kind, {
          outcome: input.outcome,
          promisedOn: promisedOn ?? null,
          note: input.note,
        });
      }
    });
    res.sendStatus(204);
  }),
);
