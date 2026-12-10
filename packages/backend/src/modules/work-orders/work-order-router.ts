import {
  type Prisma,
  type PropertyManagementAssignment,
  WorkCapability,
  WorkOrderStatus,
  WorkStaffRole,
} from '@prisma/client';
import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { ActorType } from '../audit/audit.types';
import { auditService } from '../audit/audit.service';

type Tx = Prisma.TransactionClient;
const id = z.string().min(1).max(100);
const uuid = z.string().uuid();
const note = z.string().trim().min(1).max(1000);
const instant = z
  .string()
  .datetime({ offset: true })
  .transform((s) => new Date(s));
const revision = z.number().int().min(0).max(2147483646);
const cap = z.nativeEnum(WorkCapability);
const assignmentInput = z
  .object({
    userId: id,
    propertyId: id,
    staffRole: z.nativeEnum(WorkStaffRole),
    capabilities: z
      .array(cap)
      .min(1)
      .max(14)
      .refine((items) => new Set(items).size === items.length),
    startsAt: instant,
    endsAt: instant,
    evidenceReference: note,
    supersedesId: uuid.optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.endsAt <= input.startsAt)
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'End must follow start',
      });
    if (!input.capabilities.includes('READ'))
      ctx.addIssue({
        code: 'custom',
        path: ['capabilities'],
        message: 'Read capability is required',
      });
    if (
      input.staffRole === 'CARETAKER' &&
      input.capabilities.some((item) => !['READ', 'EXECUTE', 'INSPECTION_READ', 'INSPECTION_EXECUTE'].includes(item))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['capabilities'],
        message: 'Caretakers may only read or execute assigned work',
      });
  });

export async function principal(
  tx: Tx,
  userId: string,
  subject?: string,
  lock = false,
) {
  if (lock) {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM user_roles WHERE user_id = ${userId} FOR SHARE`;
  }
  const user = await tx.user.findFirst({
    where: {
      id: userId,
      status: 'ACTIVE',
      ...(subject ? { supabaseId: subject } : {}),
    },
    select: { id: true, maintenanceIdentityRevision: true },
  });
  if (!user) throw new ForbiddenError();
  return {
    ...user,
    ...(await authorizationService.getUserPermissionsInTransaction(
      tx,
      user.id,
    )),
  };
}
type Principal = Awaited<ReturnType<typeof principal>>;
export const caller = (tx: Tx, req: Request, lock = false) =>
  principal(tx, req.user!.id, req.user!.supabaseId, lock);
export const isAdmin = (actor: Principal) =>
  actor.roles.includes(RoleName.ADMIN);
const isWorker = (actor: Principal) =>
  actor.roles.includes(RoleName.PROPERTY_MANAGER) ||
  actor.roles.includes(RoleName.CARETAKER);
export const can = (actor: Principal, permission: Permission) =>
  actor.permissions.includes(permission);
const adminOnly = (actor: Principal, permission: Permission) => {
  if (!isAdmin(actor) || !can(actor, permission)) throw new ForbiddenError();
};
export function effective(
  actor: Principal,
  now: Date,
): Prisma.PropertyManagementAssignmentWhereInput {
  return {
    userId: actor.id,
    identityRevision: actor.maintenanceIdentityRevision,
    revokedAt: null,
    startsAt: { lte: now },
    endsAt: { gt: now },
    staffRole: {
      in: [
        ...(actor.roles.includes(RoleName.PROPERTY_MANAGER)
          ? [WorkStaffRole.PROPERTY_MANAGER]
          : []),
        ...(actor.roles.includes(RoleName.CARETAKER)
          ? [WorkStaffRole.CARETAKER]
          : []),
      ],
    },
  };
}
const caps = {
  LISTING_ENQUIRY: Permission.PROPERTY_READ,
  INSPECTION_READ: Permission.INSPECTION_READ,
  INSPECTION_SCHEDULE: Permission.INSPECTION_SCHEDULE,
  INSPECTION_EXECUTE: Permission.INSPECTION_EXECUTE,
  INSPECTION_REVIEW: Permission.INSPECTION_REVIEW,
  INSPECTION_REFER: Permission.INSPECTION_REFER,
  VENDOR_READ: Permission.VENDOR_READ,
  VENDOR_MANAGE: Permission.VENDOR_MANAGE,
  READ: Permission.WORK_ORDER_READ,
  ASSIGN: Permission.WORK_ORDER_ASSIGN,
  SCHEDULE: Permission.WORK_ORDER_SCHEDULE,
  EXECUTE: Permission.WORK_ORDER_EXECUTE,
  VERIFY: Permission.WORK_ORDER_VERIFY,
  CANCEL: Permission.WORK_ORDER_CANCEL,
  ESTIMATE: Permission.WORK_ORDER_ESTIMATE,
} satisfies Record<WorkCapability, Permission>;
const unavailable = () => new NotFoundError('Work order');
export function orderScope(
  actor: Principal,
  now: Date,
): Prisma.WorkOrderWhereInput {
  if (!can(actor, caps.READ) || (!isAdmin(actor) && !isWorker(actor)))
    throw new ForbiddenError();
  if (isAdmin(actor)) return {};
  const scope = effective(actor, now);
  return {
    OR: [
      ...(actor.roles.includes(RoleName.PROPERTY_MANAGER)
        ? [
            {
              property: {
                operationsAssignments: {
                  some: {
                    ...scope,
                    staffRole: WorkStaffRole.PROPERTY_MANAGER,
                    capabilities: { has: WorkCapability.READ },
                  },
                },
              },
            },
          ]
        : []),
      ...(actor.roles.includes(RoleName.CARETAKER)
        ? [
            {
              assignment: {
                is: {
                  ...scope,
                  staffRole: WorkStaffRole.CARETAKER,
                  capabilities: { has: WorkCapability.READ },
                },
              },
            },
          ]
        : []),
    ],
  };
}
export const openVendorEngagementStatuses = [
  'PLANNED',
  'DISPATCHED',
  'OUTCOME_RECORDED',
] as const;

export function workOrderMutation<T>(operation: (tx: Tx) => Promise<T>) {
  // Lock waiters must read the state committed by the previous work-order writer.
  // Allow hosted round trips to complete through the required audit write.
  return prisma.$transaction(operation, {
    isolationLevel: 'ReadCommitted',
    timeout: 15000,
  });
}

export async function lockWorkOrder(tx: Tx, orderId: string) {
  await tx.$queryRaw`SELECT id FROM work_orders WHERE id = ${orderId} FOR UPDATE`;
}

export async function lockAssignment(tx: Tx, assignmentId: string) {
  await tx.$queryRaw`SELECT id FROM property_management_assignments WHERE id = ${assignmentId} FOR UPDATE`;
  return tx.propertyManagementAssignment.findUnique({
    where: { id: assignmentId },
  });
}
export function validAssignment(
  row: PropertyManagementAssignment,
  actor: Principal,
  propertyId: string,
  action: WorkCapability,
  now: Date,
) {
  return (
    row.propertyId === propertyId &&
    row.userId === actor.id &&
    row.identityRevision === actor.maintenanceIdentityRevision &&
    actor.roles.includes(row.staffRole as unknown as RoleName) &&
    can(actor, caps[action]) &&
    row.revokedAt === null &&
    row.startsAt <= now &&
    row.endsAt > now &&
    row.capabilities.includes('READ') &&
    row.capabilities.includes(action)
  );
}
async function assignmentEvent(
  tx: Tx,
  req: Request,
  actorId: string,
  assignmentId: string,
  kind: string,
  reason: string | null,
) {
  await tx.propertyManagementAssignmentEvent.create({
    data: { assignmentId, actorId, kind, reason, correlationId: req.id },
  });
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: actorId,
    actorType: ActorType.USER,
    entity: 'PropertyManagementAssignment',
    entityId: assignmentId,
    action: 'WORK_ASSIGNMENT_' + kind,
  });
}
async function workEvent(
  tx: Tx,
  req: Request,
  actorId: string,
  row: { id: string; revision: number; status: WorkOrderStatus },
  kind: string,
  previousStatus: WorkOrderStatus | null,
  details: Prisma.InputJsonObject,
) {
  await tx.workOrderEvent.create({
    data: {
      workOrderId: row.id,
      revision: row.revision,
      actorId,
      kind,
      previousStatus,
      status: row.status,
      details,
      correlationId: req.id,
    },
  });
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: actorId,
    actorType: ActorType.USER,
    entity: 'WorkOrder',
    entityId: row.id,
    action: 'WORK_ORDER_' + kind,
    newValues: { status: row.status, revision: row.revision },
  });
}
const selection = {
  id: true,
  propertyId: true,
  unitId: true,
  buildingId: true,
  brief: true,
  status: true,
  revision: true,
  assignmentId: true,
  completionSubmitterId: true,
  scheduledStart: true,
  scheduledEnd: true,
  createdAt: true,
  updatedAt: true,
  estimateMinor: true,
  assignment: {
    select: {
      userId: true,
      identityRevision: true,
      staffRole: true,
      startsAt: true,
      endsAt: true,
      revokedAt: true,
      user: {
        select: {
          maintenanceIdentityRevision: true,
          status: true,
          userRoles: { select: { role: { select: { name: true } } } },
        },
      },
    },
  },
} satisfies Prisma.WorkOrderSelect;
type View = Prisma.WorkOrderGetPayload<{ select: typeof selection }>;
function present(row: View, showEstimate: boolean, now: Date) {
  const {
    estimateMinor,
    assignment,
    completionSubmitterId: _completionSubmitter,
    ...base
  } = row;
  return {
    ...base,
    needsReassignment:
      row.status !== 'COMPLETED' &&
      row.status !== 'CANCELLED' &&
      assignment !== null &&
      (assignment.revokedAt !== null ||
        assignment.startsAt > now ||
        assignment.endsAt <= now ||
        assignment.user.status !== 'ACTIVE' ||
        assignment.identityRevision !==
          assignment.user.maintenanceIdentityRevision ||
        !assignment.user.userRoles.some(
          (entry) => entry.role.name === assignment.staffRole,
        )),
    ...(showEstimate
      ? { estimateMinor: estimateMinor?.toString() ?? null }
      : {}),
  };
}
const page = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    cursor: uuid.optional(),
    propertyId: id.optional(),
    status: z.nativeEnum(WorkOrderStatus).optional(),
  })
  .strict();
const transaction = (fn: (tx: Tx) => Promise<unknown>) =>
  prisma.$transaction(fn, { isolationLevel: 'RepeatableRead' });

export const workOrderRouter = Router();
const assignments = Router();
const orders = Router();
for (const router of [assignments, orders]) {
  router.use(asyncHandler(authenticate), (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
}
workOrderRouter.use('/admin/property-management-assignments', assignments);
workOrderRouter.use('/operations/work-orders', orders);

assignments.get(
  '/',
  asyncHandler(async (req, res) => {
    const input = page.omit({ status: true }).parse(req.query);
    res.json(
      await transaction(async (tx) => {
        adminOnly(await caller(tx, req), Permission.WORK_ASSIGNMENT_ADMIN);
        const where = {
          ...(input.propertyId ? { propertyId: input.propertyId } : {}),
        };
        if (
          input.cursor &&
          !(await tx.propertyManagementAssignment.findFirst({
            where: { ...where, id: input.cursor },
            select: { id: true },
          }))
        )
          throw new NotFoundError('Property assignment');
        const rows = await tx.propertyManagementAssignment.findMany({
          where,
          orderBy: [{ approvedAt: 'desc' }, { id: 'desc' }],
          take: input.limit + 1,
          ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        });
        const more = rows.length > input.limit;
        if (more) rows.pop();
        return { items: rows, nextCursor: more ? rows.at(-1)!.id : null };
      }),
    );
  }),
);
assignments.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const { limit, after } = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(30),
        after: uuid.optional(),
      })
      .strict()
      .parse(req.query);
    const assignmentId = uuid.parse(req.params['id']);
    res.json(
      await transaction(async (tx) => {
        adminOnly(await caller(tx, req), Permission.WORK_ASSIGNMENT_ADMIN);
        if (
          !(await tx.propertyManagementAssignment.findUnique({
            where: { id: assignmentId },
            select: { id: true },
          }))
        )
          throw new NotFoundError('Property assignment');
        if (
          after &&
          !(await tx.propertyManagementAssignmentEvent.findFirst({
            where: { id: after, assignmentId },
            select: { id: true },
          }))
        )
          throw new NotFoundError('Assignment event');
        const items = await tx.propertyManagementAssignmentEvent.findMany({
          where: { assignmentId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: limit + 1,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        const more = items.length > limit;
        if (more) items.pop();
        return { items, nextCursor: more ? items.at(-1)!.id : null };
      }),
    );
  }),
);
assignments.post(
  '/',
  asyncHandler(async (req, res) => {
    const value = assignmentInput.parse(req.body);
    try {
      const result = await prisma.$transaction(async (tx) => {
        const actor = await caller(tx, req, true);
        adminOnly(actor, Permission.WORK_ASSIGNMENT_ADMIN);
        if (actor.id === value.userId)
          throw new ForbiddenError(
            'Administrators may not approve their own assignment',
          );
        const old = value.supersedesId
          ? await lockAssignment(tx, value.supersedesId)
          : null;
        if (
          value.supersedesId &&
          (!old ||
            old.revokedAt ||
            old.userId !== value.userId ||
            old.propertyId !== value.propertyId)
        )
          throw new ConflictError('Assignment cannot be superseded');
        const subject = await principal(tx, value.userId, undefined, true);
        if (
          !subject.roles.includes(value.staffRole as unknown as RoleName) ||
          value.capabilities.some((action) => !can(subject, caps[action])) ||
          (value.staffRole !== 'PROPERTY_MANAGER' && value.capabilities.includes('LISTING_ENQUIRY'))
        )
          throw new ConflictError(
            'Staff role and permissions do not support this assignment',
          );
        if (
          !(await tx.property.findUnique({
            where: { id: value.propertyId },
            select: { id: true },
          }))
        )
          throw new NotFoundError('Property');
        if (value.endsAt <= new Date())
          throw new ConflictError('Assignment must end in the future');
        if (old) {
          await tx.propertyManagementAssignment.update({
            where: { id: old.id },
            data: { revokedAt: new Date() },
          });
          await assignmentEvent(tx, req, actor.id, old.id, 'SUPERSEDED', null);
        }
        const row = await tx.propertyManagementAssignment.create({
          data: {
            ...value,
            supersedesId: value.supersedesId ?? null,
            identityRevision: subject.maintenanceIdentityRevision,
            approvedById: actor.id,
          },
        });
        await assignmentEvent(tx, req, actor.id, row.id, 'APPROVED', null);
        return row;
      });
      res.status(201).json(result);
    } catch (error) {
      if (
        error instanceof Error &&
        /work_assignment_no_overlap|exclusion constraint/i.test(error.message)
      )
        throw new ConflictError(
          'An approved assignment overlaps this interval',
        );
      throw error;
    }
  }),
);
assignments.post(
  '/:id/revoke',
  asyncHandler(async (req, res) => {
    const assignmentId = uuid.parse(req.params['id']);
    const value = z.object({ reason: note }).strict().parse(req.body);
    await prisma.$transaction(async (tx) => {
      const actor = await caller(tx, req, true);
      adminOnly(actor, Permission.WORK_ASSIGNMENT_ADMIN);
      const row = await lockAssignment(tx, assignmentId);
      if (!row) throw new NotFoundError('Property assignment');
      if (row.revokedAt)
        throw new ConflictError('Assignment has already been revoked');
      await tx.propertyManagementAssignment.update({
        where: { id: row.id },
        data: { revokedAt: new Date() },
      });
      await assignmentEvent(tx, req, actor.id, row.id, 'REVOKED', value.reason);
    });
    res.status(204).end();
  }),
);

orders.get(
  '/',
  asyncHandler(async (req, res) => {
    const input = page.parse(req.query);
    res.json(
      await transaction(async (tx) => {
        const actor = await caller(tx, req);
        const now = new Date();
        const where = {
          ...orderScope(actor, now),
          ...(input.propertyId ? { propertyId: input.propertyId } : {}),
          ...(input.status ? { status: input.status } : {}),
        };
        if (
          input.cursor &&
          !(await tx.workOrder.findFirst({
            where: { ...where, id: input.cursor },
            select: { id: true },
          }))
        )
          throw unavailable();
        const rows = await tx.workOrder.findMany({
          where,
          select: selection,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: input.limit + 1,
          ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        });
        const more = rows.length > input.limit;
        if (more) rows.pop();
        const estimateScopes =
          can(actor, caps.ESTIMATE) && !isAdmin(actor)
            ? await tx.propertyManagementAssignment.findMany({
                where: {
                  ...effective(actor, now),
                  staffRole: 'PROPERTY_MANAGER',
                  capabilities: { has: WorkCapability.ESTIMATE },
                },
                select: { propertyId: true },
              })
            : [];
        const show = (propertyId: string) =>
          can(actor, caps.ESTIMATE) &&
          (isAdmin(actor) ||
            estimateScopes.some((x) => x.propertyId === propertyId));
        return {
          items: rows.map((row) => present(row, show(row.propertyId), now)),
          nextCursor: more ? rows.at(-1)!.id : null,
        };
      }),
    );
  }),
);
for (const sub of ['', '/history', '/assignees'] as const) {
  orders.get(
    '/:id' + sub,
    asyncHandler(async (req, res) => {
      const orderId = uuid.parse(req.params['id']);
      res.json(
        await transaction(async (tx) => {
          const actor = await caller(tx, req);
          const now = new Date();
          const row = await tx.workOrder.findFirst({
            where: { ...orderScope(actor, now), id: orderId },
            select: selection,
          });
          if (!row) throw unavailable();
          const manager = isAdmin(actor)
            ? null
            : await tx.propertyManagementAssignment.findFirst({
                where: {
                  ...effective(actor, now),
                  propertyId: row.propertyId,
                  staffRole: 'PROPERTY_MANAGER',
                  capabilities: { has: WorkCapability.READ },
                },
              });
          const showEstimate =
            can(actor, caps.ESTIMATE) &&
            (isAdmin(actor) ||
              Boolean(manager?.capabilities.includes('ESTIMATE')));
          const authority = isAdmin(actor)
            ? null
            : await tx.propertyManagementAssignment.findFirst({
                where: {
                  ...effective(actor, now),
                  propertyId: row.propertyId,
                  capabilities: { has: WorkCapability.READ },
                },
              });
          const allowed = (capability: WorkCapability) =>
            can(actor, caps[capability]) &&
            (isAdmin(actor) ||
              Boolean(
                authority?.capabilities.includes(capability) &&
                (authority.staffRole !== 'CARETAKER' ||
                  row.assignmentId === authority.id),
              ));
          if (!sub) {
            const view = present(row, showEstimate, now);
            const active =
              row.status !== 'COMPLETED' && row.status !== 'CANCELLED';
            const allowedActions: string[] = [];
            if (active) {
              if (
                allowed('ASSIGN') &&
                ['OPEN', 'SCHEDULED'].includes(row.status)
              )
                allowedActions.push('ASSIGN');
              if (allowed('ASSIGN') && row.status === 'IN_PROGRESS')
                allowedActions.push('HANDOFF');
              if (
                allowed('SCHEDULE') &&
                row.assignmentId &&
                !view.needsReassignment &&
                ['OPEN', 'SCHEDULED'].includes(row.status)
              )
                allowedActions.push('SCHEDULE');
              if (allowed('EXECUTE') && authority?.id === row.assignmentId) {
                if (row.status === 'SCHEDULED') allowedActions.push('START');
                if (row.status === 'IN_PROGRESS')
                  allowedActions.push('SUBMIT_COMPLETION');
              }
              if (
                allowed('VERIFY') &&
                row.status === 'COMPLETION_SUBMITTED' &&
                row.completionSubmitterId !== actor.id
              )
                allowedActions.push('COMPLETE', 'REWORK');
              if (allowed('CANCEL')) allowedActions.push('CANCEL');
              if (allowed('ESTIMATE')) allowedActions.push('ESTIMATE');
            }
            const vendorAccess =
              allowed('VENDOR_READ') ||
              (can(actor, Permission.VENDOR_COORDINATE) &&
                authority?.staffRole === 'CARETAKER' &&
                row.assignmentId === authority.id);
            return { ...view, allowedActions, vendorAccess };
          }
          if (sub === '/assignees') {
            if (
              !can(actor, caps.ASSIGN) ||
              (!isAdmin(actor) && !manager?.capabilities.includes('ASSIGN'))
            )
              throw unavailable();
            const items = await tx.propertyManagementAssignment.findMany({
              where: {
                propertyId: row.propertyId,
                startsAt: { lte: now },
                endsAt: { gt: now },
                revokedAt: null,
                capabilities: { hasEvery: ['READ', 'EXECUTE'] },
                user: { status: 'ACTIVE' },
              },
              select: {
                id: true,
                staffRole: true,
                identityRevision: true,
                user: {
                  select: {
                    id: true,
                    fullName: true,
                    maintenanceIdentityRevision: true,
                    userRoles: { select: { role: { select: { name: true } } } },
                  },
                },
              },
              orderBy: { id: 'asc' },
              take: 100,
            });
            return {
              items: items
                .filter(
                  (x) =>
                    x.identityRevision === x.user.maintenanceIdentityRevision &&
                    x.user.userRoles.some((y) => y.role.name === x.staffRole),
                )
                .map((x) => ({
                  id: x.id,
                  staffRole: x.staffRole,
                  userId: x.user.id,
                  name: x.user.fullName,
                })),
            };
          }
          const query = z
            .object({
              limit: z.coerce.number().int().min(1).max(100).default(30),
              afterRevision: z.coerce
                .number()
                .int()
                .min(0)
                .max(2147483647)
                .optional(),
            })
            .strict()
            .parse(req.query);
          const items = await tx.workOrderEvent.findMany({
            where: {
              workOrderId: row.id,
              revision: { gt: query.afterRevision ?? -1 },
            },
            select: {
              revision: true,
              kind: true,
              previousStatus: true,
              status: true,
              createdAt: true,
              actorId: isAdmin(actor),
              correlationId: isAdmin(actor),
              details: isAdmin(actor) || allowed('VERIFY'),
            },
            orderBy: { revision: 'asc' },
            take: query.limit + 1,
          });
          const more = items.length > query.limit;
          if (more) items.pop();
          return {
            items: items.map((event) => {
              if (isAdmin(actor) || !allowed('VERIFY')) return event;
              const { details, ...visible } = event;
              if (event.kind !== 'SUBMIT_COMPLETION') return visible;
              const evidence = z.object({ evidence: note }).safeParse(details);
              return evidence.success
                ? { ...visible, details: evidence.data }
                : visible;
            }),
            nextRevision: more ? items.at(-1)!.revision : null,
          };
        }),
      );
    }),
  );
}

orders.post(
  '/convert',
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        requestId: uuid,
        expectedRevision: revision,
        brief: z.string().trim().min(5).max(1000),
      })
      .strict()
      .parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const actor = await caller(tx, req, true);
      adminOnly(actor, Permission.WORK_ORDER_CONVERT);
      await tx.$queryRaw`SELECT id FROM maintenance_requests WHERE id = ${input.requestId} FOR UPDATE`;
      const source = await tx.maintenanceRequest.findUnique({
        where: { id: input.requestId },
        select: {
          id: true,
          status: true,
          revision: true,
          propertyId: true,
          unitId: true,
          buildingId: true,
        },
      });
      if (!source) throw new NotFoundError('Maintenance request');
      if (
        source.status !== 'READY_FOR_WORK_ORDER' ||
        source.revision !== input.expectedRevision
      )
        throw new ConflictError('Request is stale or not ready for conversion');
      const prior = await tx.workOrder.findUnique({
        where: { requestId: source.id },
        select: selection,
      });
      if (prior) {
        if (prior.brief !== input.brief)
          throw new ConflictError(
            'A work order already exists for this request',
          );
        return { row: prior, created: false };
      }
      if (!source.unitId) throw new ConflictError('Select a unit through a supported work-order workflow before conversion');
      await tx.$queryRaw`SELECT id FROM units WHERE id = ${source.unitId} FOR SHARE`;
      const unit = await tx.unit.findUnique({
        where: { id: source.unitId },
        select: { propertyId: true, buildingId: true },
      });
      if (
        !unit ||
        unit.propertyId !== source.propertyId ||
        unit.buildingId !== source.buildingId
      )
        throw new ConflictError(
          'Current unit attribution requires administrator review',
        );
      if (source.buildingId) {
        await tx.$queryRaw`SELECT id FROM buildings WHERE id = ${source.buildingId} FOR SHARE`;
        const building = await tx.building.findUnique({
          where: { id: source.buildingId },
          select: { propertyId: true },
        });
        if (building?.propertyId !== source.propertyId)
          throw new ConflictError(
            'Current building attribution requires administrator review',
          );
      }
      const row = await tx.workOrder.create({
        data: {
          requestId: source.id,
          propertyId: source.propertyId,
          unitId: source.unitId,
          buildingId: source.buildingId,
          brief: input.brief,
        },
        select: selection,
      });
      await workEvent(tx, req, actor.id, row, 'CONVERTED', null, {
        requestId: source.id,
      });
      return { row, created: true };
    });
    res
      .status(result.created ? 201 : 200)
      .json(present(result.row, true, new Date()));
  }),
);

const actions = {
  ASSIGN: z
    .object({
      action: z.literal('ASSIGN'),
      expectedRevision: revision,
      assignmentId: uuid,
    })
    .strict(),
  HANDOFF: z
    .object({
      action: z.literal('HANDOFF'),
      expectedRevision: revision,
      assignmentId: uuid,
      reason: note,
    })
    .strict(),
  SCHEDULE: z
    .object({
      action: z.literal('SCHEDULE'),
      expectedRevision: revision,
      start: instant,
      end: instant,
    })
    .strict(),
  START: z
    .object({ action: z.literal('START'), expectedRevision: revision })
    .strict(),
  SUBMIT_COMPLETION: z
    .object({
      action: z.literal('SUBMIT_COMPLETION'),
      expectedRevision: revision,
      evidence: note,
    })
    .strict(),
  COMPLETE: z
    .object({
      action: z.literal('COMPLETE'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  REWORK: z
    .object({
      action: z.literal('REWORK'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  CANCEL: z
    .object({
      action: z.literal('CANCEL'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  ESTIMATE: z
    .object({
      action: z.literal('ESTIMATE'),
      expectedRevision: revision,
      estimateMinor: z.string().regex(/^(0|[1-9][0-9]{0,14})$/),
    })
    .strict(),
};
const mutation = z.discriminatedUnion('action', [
  actions.ASSIGN,
  actions.HANDOFF,
  actions.SCHEDULE,
  actions.START,
  actions.SUBMIT_COMPLETION,
  actions.COMPLETE,
  actions.REWORK,
  actions.CANCEL,
  actions.ESTIMATE,
]);
const required = {
  ASSIGN: 'ASSIGN',
  HANDOFF: 'ASSIGN',
  SCHEDULE: 'SCHEDULE',
  START: 'EXECUTE',
  SUBMIT_COMPLETION: 'EXECUTE',
  COMPLETE: 'VERIFY',
  REWORK: 'VERIFY',
  CANCEL: 'CANCEL',
  ESTIMATE: 'ESTIMATE',
} satisfies Record<keyof typeof actions, WorkCapability>;

orders.post(
  '/:id/actions',
  asyncHandler(async (req, res) => {
    const orderId = uuid.parse(req.params['id']);
    const input = mutation.parse(req.body);
    const action = required[input.action];
    const result = await workOrderMutation(async (tx) => {
      const actor = await caller(tx, req, true);
      const now = new Date();
      const scope = orderScope(actor, now);
      const scoped = await tx.workOrder.findFirst({
        where: { ...scope, id: orderId },
        select: { id: true },
      });
      if (!scoped) throw unavailable();
      if (!can(actor, caps[action])) throw new ForbiddenError();
      await lockWorkOrder(tx, orderId);
      const row = await tx.workOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      // Lock the order before all involved assignment rows, in stable ID order.
      // Revocation takes the assignment row lock without acquiring order locks.
      const candidate = !isAdmin(actor)
        ? await tx.propertyManagementAssignment.findFirst({
            where: {
              ...effective(actor, new Date()),
              propertyId: row.propertyId,
            },
            select: { id: true },
          })
        : null;
      const target =
        input.action === 'ASSIGN' || input.action === 'HANDOFF'
          ? input.assignmentId
          : row.assignmentId;
      const locks = new Map<string, PropertyManagementAssignment>();
      for (const key of [
        ...new Set(
          [
            candidate?.id,
            target,
            input.action === 'HANDOFF' ? row.assignmentId : null,
          ].filter((value): value is string => Boolean(value)),
        ),
      ].sort()) {
        const locked = await lockAssignment(tx, key);
        if (locked) locks.set(key, locked);
      }
      const checkedAt = new Date();
      const authority = candidate ? locks.get(candidate.id) : undefined;
      if (
        !isAdmin(actor) &&
        (!authority ||
          !validAssignment(
            authority,
            actor,
            row.propertyId,
            action,
            checkedAt,
          ) ||
          (authority.staffRole === 'CARETAKER' &&
            row.assignmentId !== authority.id))
      )
        throw unavailable();
      if (
        action === 'EXECUTE' &&
        (!authority || row.assignmentId !== authority.id)
      )
        throw new ForbiddenError(
          'Only the assigned worker may execute or submit completion',
        );
      if (
        row.revision !== input.expectedRevision ||
        ['COMPLETED', 'CANCELLED'].includes(row.status)
      )
        throw new ConflictError('Order revision or status has changed');

      const activeWorker = async () => {
        const assigned = target ? locks.get(target) : undefined;
        if (!assigned || assigned.propertyId !== row.propertyId)
          throw new NotFoundError('Eligible work assignment');
        let worker: Principal;
        try {
          worker = await principal(tx, assigned.userId, undefined, true);
        } catch (error) {
          if (error instanceof ForbiddenError)
            throw new ConflictError('Worker is no longer eligible');
          throw error;
        }
        if (
          !validAssignment(
            assigned,
            worker,
            row.propertyId,
            'EXECUTE',
            new Date(),
          )
        )
          throw new ConflictError('Worker is no longer eligible');
        return assigned;
      };
      const data: Prisma.WorkOrderUncheckedUpdateInput = {
        revision: { increment: 1 },
      };
      let details: Prisma.InputJsonObject = {};
      const requireState = (...allowed: WorkOrderStatus[]) => {
        if (!allowed.includes(row.status))
          throw new ConflictError('Work-order transition is not allowed');
      };
      switch (input.action) {
        case 'ASSIGN': {
          requireState('OPEN', 'SCHEDULED');
          const worker = await activeWorker();
          const resetSchedule =
            row.status === 'SCHEDULED' &&
            (worker.startsAt > row.scheduledStart! ||
              worker.endsAt < row.scheduledEnd! ||
              row.scheduledEnd! <= checkedAt);
          if (resetSchedule) {
            data.status = 'OPEN';
            data.scheduledStart = null;
            data.scheduledEnd = null;
          }
          data.assignmentId = worker.id;
          details = {
            previousAssignmentId: row.assignmentId,
            assignmentId: worker.id,
            resetSchedule,
          };
          break;
        }
        case 'HANDOFF': {
          requireState('IN_PROGRESS');
          const previous = row.assignmentId
            ? locks.get(row.assignmentId)
            : undefined;
          const worker = await activeWorker();
          if (!previous || worker.userId === previous.userId)
            throw new ConflictError(
              'Handoff requires a different eligible worker',
            );
          data.assignmentId = worker.id;
          data.status = 'OPEN';
          data.scheduledStart = null;
          data.scheduledEnd = null;
          data.completionSubmitterId = null;
          details = {
            reason: input.reason,
            previousAssignmentId: previous.id,
            previousWorkerId: previous.userId,
            assignmentId: worker.id,
            workerId: worker.userId,
          };
          break;
        }
        case 'SCHEDULE': {
          requireState('OPEN', 'SCHEDULED');
          const worker = await activeWorker();
          if (
            input.end <= input.start ||
            input.end <= new Date() ||
            input.start < worker.startsAt ||
            input.end > worker.endsAt
          )
            throw new ConflictError(
              'Schedule must be ordered and within the worker assignment',
            );
          data.scheduledStart = input.start;
          data.scheduledEnd = input.end;
          data.status = 'SCHEDULED';
          details = {
            start: input.start.toISOString(),
            end: input.end.toISOString(),
          };
          break;
        }
        case 'START':
          requireState('SCHEDULED');
          data.status = 'IN_PROGRESS';
          break;
        case 'SUBMIT_COMPLETION':
          requireState('IN_PROGRESS');
          data.status = 'COMPLETION_SUBMITTED';
          data.completionSubmitterId = actor.id;
          details = { evidence: input.evidence };
          break;
        case 'COMPLETE':
        case 'REWORK':
          requireState('COMPLETION_SUBMITTED');
          if (
            !row.completionSubmitterId ||
            row.completionSubmitterId === actor.id
          )
            throw new ForbiddenError(
              'Independent completion reviewer is required',
            );
          data.status =
            input.action === 'COMPLETE' ? 'COMPLETED' : 'IN_PROGRESS';
          details = { reason: input.reason };
          break;
        case 'CANCEL':
          data.status = 'CANCELLED';
          details = { reason: input.reason };
          break;
        case 'ESTIMATE':
          data.estimateMinor = BigInt(input.estimateMinor);
          details = { estimateMinor: input.estimateMinor, currency: 'KES' };
          break;
      }
      // Vendor mutations take the same order lock before checking or changing engagement state.
      if (input.action === 'COMPLETE' || input.action === 'CANCEL') {
        const openEngagement = await tx.workOrderVendorEngagement.findFirst({
          where: {
            workOrderId: row.id,
            status: { in: [...openVendorEngagementStatuses] },
          },
          select: { id: true },
        });
        if (openEngagement)
          throw new ConflictError(
            'Resolve the open vendor engagement before closing the work order',
          );
      }
      const updated = await tx.workOrder.update({
        where: { id: row.id },
        data,
        select: selection,
      });
      await workEvent(
        tx,
        req,
        actor.id,
        updated,
        input.action,
        row.status,
        details,
      );
      const showEstimate =
        can(actor, caps.ESTIMATE) &&
        (isAdmin(actor) ||
          Boolean(authority?.capabilities.includes('ESTIMATE')));
      return present(updated, showEstimate, checkedAt);
    });
    res.json(result);
  }),
);
