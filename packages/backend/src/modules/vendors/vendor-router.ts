import {
  type Prisma,
  MaintenanceCategory,
  VendorType,
  type VendorEngagementStatus,
} from '@prisma/client';
import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { authenticate } from '@middleware/authenticate';
import { asyncHandler } from '@middleware/async-handler';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@middleware/error-handler';
import { Permission, RoleName } from '@security/permissions';
import { ActorType } from '../audit/audit.types';
import { auditService } from '../audit/audit.service';
import {
  caller,
  can,
  effective,
  isAdmin,
  lockAssignment,
  lockWorkOrder,
  openVendorEngagementStatuses,
  orderScope,
  principal,
  validAssignment,
  workOrderMutation,
} from '../work-orders/work-order-router';

type Tx = Prisma.TransactionClient;
const uuid = z.string().uuid();
const id = z.string().min(1).max(100);
const note = z.string().trim().min(1).max(1000);
const revision = z.number().int().min(0).max(2147483646);
const instant = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value));
const pagination = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    cursor: uuid.optional(),
  })
  .strict();
const historyPage = pagination.omit({ cursor: true }).extend({
  afterRevision: z.coerce.number().int().min(0).max(2147483647).optional(),
});
export const vendorProfile = z
  .object({
    type: z.nativeEnum(VendorType),
    displayName: z.string().trim().min(2).max(150),
    contactName: z.string().trim().min(1).max(150).nullable().optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ()-]{5,30}$/)
      .nullable()
      .optional(),
    email: z.string().trim().email().max(254).nullable().optional(),
  })
  .strict();
const vendorMutation = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('VERIFY'),
      expectedRevision: revision,
      evidenceReference: note,
      method: note,
    })
    .strict(),
  z
    .object({ action: z.literal('ACTIVATE'), expectedRevision: revision })
    .strict(),
  z
    .object({
      action: z.literal('SUSPEND'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  z
    .object({
      action: z.literal('DEACTIVATE'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  z
    .object({
      action: z.literal('REVIEW_PROFILE'),
      expectedRevision: revision,
      profile: vendorProfile,
      reason: note,
    })
    .strict(),
]);
const approvalInput = z
  .object({
    expectedRevision: revision,
    propertyId: id,
    category: z.nativeEnum(MaintenanceCategory),
    startsAt: instant,
    endsAt: instant,
    evidenceReference: note,
    supersedesId: uuid.optional(),
  })
  .strict();
const engagementInput = z
  .object({
    expectedWorkRevision: revision,
    approvalId: uuid,
    brief: note,
    startsAt: instant,
    endsAt: instant,
  })
  .strict();
const changeEngagement = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('RESCHEDULE'),
      expectedRevision: revision,
      startsAt: instant,
      endsAt: instant,
    })
    .strict(),
  z
    .object({ action: z.literal('DISPATCH'), expectedRevision: revision })
    .strict(),
  z
    .object({
      action: z.literal('RECORD_OUTCOME'),
      expectedRevision: revision,
      outcome: note,
    })
    .strict(),
  z.object({ action: z.literal('CLOSE'), expectedRevision: revision }).strict(),
  z
    .object({
      action: z.literal('INTERRUPT'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  z
    .object({
      action: z.literal('CANCEL'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
]);
const unavailable = () => new NotFoundError('Vendor resource');
const checkRevision = (current: number, expected: number) => {
  if (current !== expected)
    throw new ConflictError('Resource revision has changed');
};
const covering = (
  window: { startsAt: Date; endsAt: Date },
  planned: { startsAt: Date; endsAt: Date },
) =>
  planned.startsAt < planned.endsAt &&
  window.startsAt <= planned.startsAt &&
  planned.endsAt <= window.endsAt;
function admin(actor: Awaited<ReturnType<typeof caller>>) {
  if (!isAdmin(actor) || !can(actor, Permission.VENDOR_ADMIN))
    throw new ForbiddenError();
}
async function audit(
  tx: Tx,
  req: Request,
  actorId: string,
  entity: string,
  entityId: string,
  kind: string,
  rev: number,
) {
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: actorId,
    actorType: ActorType.USER,
    entity,
    entityId,
    action: 'VENDOR_' + kind,
    newValues: { revision: rev },
  });
}
async function vendorEvent(
  tx: Tx,
  req: Request,
  actorId: string,
  vendor: { id: string; revision: number },
  kind: string,
  details: Prisma.InputJsonObject,
) {
  await tx.vendorEvent.create({
    data: {
      vendorId: vendor.id,
      revision: vendor.revision,
      actorId,
      kind,
      details,
      correlationId: req.id,
    },
  });
  await audit(tx, req, actorId, 'Vendor', vendor.id, kind, vendor.revision);
}
async function engagementEvent(
  tx: Tx,
  req: Request,
  actorId: string,
  row: { id: string; revision: number; status: VendorEngagementStatus },
  previousStatus: VendorEngagementStatus | null,
  kind: string,
  details: Prisma.InputJsonObject,
) {
  await tx.vendorEngagementEvent.create({
    data: {
      engagementId: row.id,
      revision: row.revision,
      status: row.status,
      previousStatus,
      actorId,
      kind,
      details,
      correlationId: req.id,
    },
  });
  await audit(
    tx,
    req,
    actorId,
    'WorkOrderVendorEngagement',
    row.id,
    kind,
    row.revision,
  );
}
async function vendorForUpdate(tx: Tx, vendorId: string) {
  await tx.$queryRaw`SELECT id FROM vendors WHERE id = ${vendorId} FOR UPDATE`;
  const row = await tx.vendor.findUnique({ where: { id: vendorId } });
  if (!row) throw unavailable();
  return row;
}
async function approvalForUpdate(tx: Tx, approvalId: string) {
  await tx.$queryRaw`SELECT id FROM vendor_property_approvals WHERE id = ${approvalId} FOR UPDATE`;
  const row = await tx.vendorPropertyApproval.findUnique({
    where: { id: approvalId },
  });
  if (!row) throw unavailable();
  return row;
}
const read = (fn: (tx: Tx) => Promise<unknown>) =>
  prisma.$transaction(fn, { isolationLevel: 'RepeatableRead' });

export const vendorRouter = Router();
const registry = Router();
const operations = Router({ mergeParams: true });
for (const router of [registry, operations]) {
  router.use(asyncHandler(authenticate), (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
}
vendorRouter.use('/admin/vendors', registry);
vendorRouter.use(
  '/operations/work-orders/:orderId/vendor-engagements',
  operations,
);

registry.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = pagination.parse(req.query);
    res.json(
      await read(async (tx) => {
        admin(await caller(tx, req));
        if (
          q.cursor &&
          !(await tx.vendor.findUnique({
            where: { id: q.cursor },
            select: { id: true },
          }))
        )
          throw unavailable();
        const items = await tx.vendor.findMany({
          take: q.limit + 1,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        });
        const more = items.length > q.limit;
        if (more) items.pop();
        return { items, nextCursor: more ? items.at(-1)!.id : null };
      }),
    );
  }),
);
registry.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const vendorId = uuid.parse(req.params['id']);
    res.json(
      await read(async (tx) => {
        admin(await caller(tx, req));
        const vendor = await tx.vendor.findUnique({ where: { id: vendorId } });
        if (!vendor) throw unavailable();
        return vendor;
      }),
    );
  }),
);
registry.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const vendorId = uuid.parse(req.params['id']);
    const q = historyPage.parse(req.query);
    res.json(
      await read(async (tx) => {
        admin(await caller(tx, req));
        if (
          !(await tx.vendor.findUnique({
            where: { id: vendorId },
            select: { id: true },
          }))
        )
          throw unavailable();
        const items = await tx.vendorEvent.findMany({
          where: { vendorId, revision: { gt: q.afterRevision ?? -1 } },
          orderBy: { revision: 'asc' },
          take: q.limit + 1,
        });
        const more = items.length > q.limit;
        if (more) items.pop();
        return { items, nextRevision: more ? items.at(-1)!.revision : null };
      }),
    );
  }),
);
for (const child of ['approvals', 'service-history'] as const) {
  registry.get(
    '/:id/' + child,
    asyncHandler(async (req, res) => {
      const vendorId = uuid.parse(req.params['id']);
      const q = pagination.parse(req.query);
      res.json(
        await read(async (tx) => {
          admin(await caller(tx, req));
          if (
            !(await tx.vendor.findUnique({
              where: { id: vendorId },
              select: { id: true },
            }))
          )
            throw unavailable();
          if (q.cursor) {
            const found =
              child === 'approvals'
                ? await tx.vendorPropertyApproval.findFirst({
                    where: { id: q.cursor, vendorId },
                    select: { id: true },
                  })
                : await tx.workOrderVendorEngagement.findFirst({
                    where: { id: q.cursor, approval: { vendorId } },
                    select: { id: true },
                  });
            if (!found) throw unavailable();
          }
          const controls = {
            take: q.limit + 1,
            ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
          };
          const items =
            child === 'approvals'
              ? await tx.vendorPropertyApproval.findMany({
                  where: { vendorId },
                  orderBy: { id: 'asc' },
                  ...controls,
                })
              : await tx.workOrderVendorEngagement.findMany({
                  where: { approval: { vendorId } },
                  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                  ...controls,
                });
          const more = items.length > q.limit;
          if (more) items.pop();
          return { items, nextCursor: more ? items.at(-1)!.id : null };
        }),
      );
    }),
  );
}
export async function registerVendor(
  tx: Tx, req: Request, actorId: string, value: z.infer<typeof vendorProfile>,
) {
  const row = await tx.vendor.create({
    data: {
      ...value,
      contactName: value.contactName ?? null,
      phone: value.phone ?? null,
      email: value.email ?? null,
    },
  });
  await vendorEvent(tx, req, actorId, row, 'REGISTERED', {
    type: row.type,
    displayName: row.displayName,
  });
  return row;
}

registry.post(
  '/',
  asyncHandler(async (req, res) => {
    const value = vendorProfile.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const actor = await caller(tx, req, true);
      admin(actor);
      return registerVendor(tx, req, actor.id, value);
    });
    res.status(201).json(result);
  }),
);
registry.post(
  '/:id/actions',
  asyncHandler(async (req, res) => {
    const vendorId = uuid.parse(req.params['id']);
    const value = vendorMutation.parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const actor = await caller(tx, req, true);
      admin(actor);
      const row = await vendorForUpdate(tx, vendorId);
      checkRevision(row.revision, value.expectedRevision);
      const data: Prisma.VendorUpdateInput = { revision: { increment: 1 } };
      let details: Prisma.InputJsonObject = { previousStatus: row.status };
      switch (value.action) {
        case 'VERIFY':
          if (!['PENDING', 'SUSPENDED', 'INACTIVE'].includes(row.status))
            throw new ConflictError('Vendor is not awaiting verification');
          data.status = 'VERIFIED';
          data.verificationVersion = { increment: 1 };
          details = {
            ...details,
            evidenceReference: value.evidenceReference,
            method: value.method,
            verificationVersion: row.verificationVersion + 1,
            type: row.type,
            displayName: row.displayName,
          };
          break;
        case 'ACTIVATE':
          if (row.status !== 'VERIFIED')
            throw new ConflictError('Verified vendor identity is required');
          data.status = 'ACTIVE';
          details = {
            ...details,
            verificationVersion: row.verificationVersion,
          };
          break;
        case 'SUSPEND':
          if (row.status !== 'ACTIVE')
            throw new ConflictError('Only an active vendor can be suspended');
          data.status = 'SUSPENDED';
          details = { ...details, reason: value.reason };
          break;
        case 'DEACTIVATE':
          if (row.status === 'INACTIVE')
            throw new ConflictError('Vendor is already inactive');
          data.status = 'INACTIVE';
          details = { ...details, reason: value.reason };
          break;
        case 'REVIEW_PROFILE':
          Object.assign(data, value.profile, { status: 'PENDING' });
          details = {
            ...details,
            reason: value.reason,
            priorName: row.displayName,
            displayName: value.profile.displayName,
            priorType: row.type,
            type: value.profile.type,
          };
          break;
      }
      const updated = await tx.vendor.update({ where: { id: row.id }, data });
      await vendorEvent(tx, req, actor.id, updated, value.action, details);
      return updated;
    });
    res.json(result);
  }),
);
registry.post(
  '/:id/approvals',
  asyncHandler(async (req, res) => {
    const vendorId = uuid.parse(req.params['id']);
    const value = approvalInput.parse(req.body);
    try {
      const approval = await prisma.$transaction(async (tx) => {
        const actor = await caller(tx, req, true);
        admin(actor);
        const row = await vendorForUpdate(tx, vendorId);
        checkRevision(row.revision, value.expectedRevision);
        if (
          row.status !== 'ACTIVE' ||
          value.startsAt >= value.endsAt ||
          value.endsAt <= new Date()
        )
          throw new ConflictError(
            'Active vendor and a valid approval interval are required',
          );
        await tx.$queryRaw`SELECT id FROM public.properties WHERE id = ${value.propertyId} FOR UPDATE`;
        const property = await tx.property.findUnique({
          where: { id: value.propertyId }, select: { status: true },
        });
        if (!property) throw unavailable();
        if (property.status === 'ARCHIVED' || property.status === 'INACTIVE') {
          throw new ConflictError('Property is unavailable for vendor approval');
        }
        const prior = value.supersedesId
          ? await approvalForUpdate(tx, value.supersedesId)
          : null;
        if (prior) {
          if (
            prior.vendorId !== row.id ||
            prior.propertyId !== value.propertyId ||
            prior.category !== value.category ||
            prior.revokedAt
          )
            throw new ConflictError('Approval cannot be superseded');
          await tx.vendorPropertyApproval.update({
            where: { id: prior.id },
            data: { revokedAt: new Date() },
          });
        }
        const record = await tx.vendorPropertyApproval.create({
          data: {
            vendorId,
            propertyId: value.propertyId,
            category: value.category,
            startsAt: value.startsAt,
            endsAt: value.endsAt,
            verificationVersion: row.verificationVersion,
            supersedesId: prior?.id ?? null,
          },
        });
        const updated = await tx.vendor.update({
          where: { id: row.id },
          data: { revision: { increment: 1 } },
        });
        await vendorEvent(tx, req, actor.id, updated, 'APPROVAL_ISSUED', {
          approvalId: record.id,
          supersedesId: prior?.id ?? null,
          evidenceReference: value.evidenceReference,
        });
        return { approval: record, vendorRevision: updated.revision };
      });
      res.status(201).json(approval);
    } catch (error) {
      if (
        error instanceof Error &&
        /vendor_approval_no_overlap/i.test(error.message)
      )
        throw new ConflictError('A live approval overlaps this window');
      throw error;
    }
  }),
);
registry.post(
  '/:id/approvals/:approvalId/revoke',
  asyncHandler(async (req, res) => {
    const vendorId = uuid.parse(req.params['id']);
    const approvalId = uuid.parse(req.params['approvalId']);
    const value = z
      .object({ expectedRevision: revision, reason: note })
      .strict()
      .parse(req.body);
    res.json(
      await prisma.$transaction(async (tx) => {
        const actor = await caller(tx, req, true);
        admin(actor);
        const vendor = await vendorForUpdate(tx, vendorId);
        checkRevision(vendor.revision, value.expectedRevision);
        const belongs = await tx.vendorPropertyApproval.findFirst({
          where: { id: approvalId, vendorId },
          select: { id: true },
        });
        if (!belongs) throw unavailable();
        const approval = await approvalForUpdate(tx, approvalId);
        if (approval.revokedAt)
          throw new ConflictError('Approval is already revoked');
        await tx.vendorPropertyApproval.update({
          where: { id: approvalId },
          data: { revokedAt: new Date() },
        });
        const updated = await tx.vendor.update({
          where: { id: vendorId },
          data: { revision: { increment: 1 } },
        });
        await vendorEvent(tx, req, actor.id, updated, 'APPROVAL_REVOKED', {
          approvalId,
          reason: value.reason,
        });
        return { vendorRevision: updated.revision };
      }),
    );
  }),
);

async function workAccess(
  tx: Tx,
  req: Request,
  mode: 'read' | 'manage',
  lock = false,
) {
  const orderId = uuid.parse(req.params['orderId']);
  const actor = await caller(tx, req, lock);
  const now = new Date();
  const scope = orderScope(actor, now);
  if (
    !can(
      actor,
      mode === 'manage' ? Permission.VENDOR_MANAGE : Permission.VENDOR_READ,
    ) &&
    !(mode === 'read' && can(actor, Permission.VENDOR_COORDINATE))
  )
    throw new ForbiddenError();
  const where = { ...scope, id: orderId };
  const select = {
    id: true,
    propertyId: true,
    assignmentId: true,
    status: true,
    revision: true,
    scheduledStart: true,
    scheduledEnd: true,
    request: { select: { category: true } },
  } satisfies Prisma.WorkOrderSelect;
  let order = await tx.workOrder.findFirst({ where, select });
  if (!order) throw unavailable();
  if (lock) {
    await lockWorkOrder(tx, orderId);
    order = await tx.workOrder.findFirst({
      where: { ...orderScope(actor, new Date()), id: orderId },
      select,
    });
    if (!order) throw unavailable();
  }
  const capability = mode === 'manage' ? 'VENDOR_MANAGE' : 'VENDOR_READ';
  const assignment = isAdmin(actor)
    ? null
    : await tx.propertyManagementAssignment.findFirst({
        where: {
          ...effective(actor, new Date()),
          propertyId: order.propertyId,
          staffRole: 'PROPERTY_MANAGER',
          capabilities: { has: capability },
        },
      });
  const held = new Map<string, Awaited<ReturnType<typeof lockAssignment>>>();
  if (lock) {
    const ids = [
      ...new Set(
        [assignment?.id, order.assignmentId].filter((value): value is string =>
          Boolean(value),
        ),
      ),
    ].sort();
    for (const key of ids) held.set(key, await lockAssignment(tx, key));
  }
  const worker = order.assignmentId
    ? (held.get(order.assignmentId) ?? null)
    : null;
  if (isAdmin(actor))
    return {
      actor,
      order,
      coordination: false,
      canManage: true,
      authority: null,
      worker,
    };
  if (assignment) {
    const authority = lock ? held.get(assignment.id) : assignment;
    if (
      authority &&
      validAssignment(
        authority,
        actor,
        order.propertyId,
        capability,
        new Date(),
      )
    )
      return {
        actor,
        order,
        coordination: false,
        authority,
        worker,
        canManage: validAssignment(
          authority,
          actor,
          order.propertyId,
          'VENDOR_MANAGE',
          new Date(),
        ),
      };
  }
  if (
    mode === 'read' &&
    order.assignmentId &&
    actor.roles.includes(RoleName.CARETAKER)
  ) {
    const worker = await tx.propertyManagementAssignment.findUnique({
      where: { id: order.assignmentId },
    });
    if (
      worker?.staffRole === 'CARETAKER' &&
      validAssignment(worker, actor, order.propertyId, 'READ', new Date())
    )
      return {
        actor,
        order,
        coordination: true,
        canManage: false,
        authority: null,
        worker: null,
      };
  }
  throw unavailable();
}
const engagementSelect = {
  id: true,
  workOrderId: true,
  approvalId: true,
  vendorReference: true,
  vendorDisplayName: true,
  verificationVersion: true,
  brief: true,
  startsAt: true,
  endsAt: true,
  status: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
  approval: {
    include: {
      vendor: { select: { id: true, status: true, verificationVersion: true } },
    },
  },
} satisfies Prisma.WorkOrderVendorEngagementSelect;
type Engagement = Prisma.WorkOrderVendorEngagementGetPayload<{
  select: typeof engagementSelect;
}>;
function approvalValid(
  approval: Engagement['approval'],
  window: { startsAt: Date; endsAt: Date },
  checkAt: Date,
) {
  return (
    approval.vendor.status === 'ACTIVE' &&
    approval.verificationVersion === approval.vendor.verificationVersion &&
    !approval.revokedAt &&
    approval.endsAt > checkAt &&
    covering(approval, window)
  );
}
function engagementView(row: Engagement, coordination: boolean) {
  const { approval, ...item } = row;
  const requiresReview =
    (openVendorEngagementStatuses as readonly string[]).includes(row.status) &&
    !approvalValid(approval, row, new Date());
  return coordination
    ? {
        id: row.id,
        vendorDisplayName: row.vendorDisplayName,
        brief: row.brief,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        status: row.status,
        requiresReview,
      }
    : { ...item, requiresReview };
}
operations.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = pagination.parse(req.query);
    res.json(
      await read(async (tx) => {
        const { order, coordination, canManage } = await workAccess(
          tx,
          req,
          'read',
        );
        const where = {
          workOrderId: order.id,
          ...(coordination
            ? { status: { in: [...openVendorEngagementStatuses] } }
            : {}),
        };
        if (
          q.cursor &&
          !(await tx.workOrderVendorEngagement.findFirst({
            where: { ...where, id: q.cursor },
            select: { id: true },
          }))
        )
          throw unavailable();
        const items = await tx.workOrderVendorEngagement.findMany({
          where,
          select: engagementSelect,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: q.limit + 1,
          ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        });
        const more = items.length > q.limit;
        if (more) items.pop();
        return {
          items: items.map((row) => engagementView(row, coordination)),
          nextCursor: more ? items.at(-1)!.id : null,
          ...(!coordination ? { workRevision: order.revision } : {}),
          canManage,
        };
      }),
    );
  }),
);
operations.get(
  '/eligible',
  asyncHandler(async (req, res) => {
    const q = pagination
      .extend({ startsAt: instant, endsAt: instant })
      .parse(req.query);
    res.json(
      await read(async (tx) => {
        const { order } = await workAccess(tx, req, 'manage');
        if (q.startsAt >= q.endsAt || q.endsAt <= new Date())
          throw new ConflictError('A valid future access window is required');
        const where = {
          propertyId: order.propertyId,
          category: order.request.category,
          startsAt: { lte: q.startsAt },
          endsAt: { gte: q.endsAt },
          revokedAt: null,
          vendor: { status: 'ACTIVE' as const },
          verificationVersion: { gt: 0 },
        };
        if (q.cursor) {
          const anchor = await tx.vendorPropertyApproval.findFirst({
            where: { ...where, id: q.cursor },
            select: {
              verificationVersion: true,
              vendor: { select: { verificationVersion: true } },
            },
          });
          if (
            !anchor ||
            anchor.verificationVersion !== anchor.vendor.verificationVersion
          )
            throw unavailable();
        }
        const iterator = await tx.$queryRaw<
          Array<{ id: string; displayName: string; reference: string }>
        >`
      SELECT a.id, v."displayName", v.reference FROM vendor_property_approvals a JOIN vendors v ON v.id=a."vendorId"
      WHERE a."propertyId"=${order.propertyId} AND a.category::text=${order.request.category}
        AND a."startsAt"<=${q.startsAt} AND a."endsAt">=${q.endsAt} AND a."revokedAt" IS NULL
        AND v.status='ACTIVE' AND a."verificationVersion"=v."verificationVersion"
        AND a.id > ${q.cursor ?? ''}
      ORDER BY a.id LIMIT ${q.limit + 1}
    `;
        const more = iterator.length > q.limit;
        if (more) iterator.pop();
        return {
          items: iterator,
          nextCursor: more ? iterator.at(-1)!.id : null,
        };
      }),
    );
  }),
);
operations.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const engagementId = uuid.parse(req.params['id']);
    const q = historyPage.parse(req.query);
    res.json(
      await read(async (tx) => {
        const { order, actor, coordination } = await workAccess(
          tx,
          req,
          'read',
        );
        if (
          coordination ||
          !(await tx.workOrderVendorEngagement.findFirst({
            where: { id: engagementId, workOrderId: order.id },
            select: { id: true },
          }))
        )
          throw unavailable();
        const items = await tx.vendorEngagementEvent.findMany({
          where: { engagementId, revision: { gt: q.afterRevision ?? -1 } },
          select: {
            revision: true,
            kind: true,
            previousStatus: true,
            status: true,
            createdAt: true,
            actorId: isAdmin(actor),
            correlationId: isAdmin(actor),
            details: isAdmin(actor),
          },
          orderBy: { revision: 'asc' },
          take: q.limit + 1,
        });
        const more = items.length > q.limit;
        if (more) items.pop();
        return { items, nextRevision: more ? items.at(-1)!.revision : null };
      }),
    );
  }),
);

// Authority (user and roles), work order, staff assignment, vendor, then approval.
// Registry mutations lock the vendor before its approval and never acquire work or staff locks.
async function lockEligible(
  tx: Tx,
  approvalId: string,
  propertyId: string,
  category: MaintenanceCategory,
) {
  const pointer = await tx.vendorPropertyApproval.findFirst({
    where: { id: approvalId, propertyId, category },
    select: { vendorId: true },
  });
  if (!pointer) throw unavailable();
  const vendor = await vendorForUpdate(tx, pointer.vendorId);
  const row = await approvalForUpdate(tx, approvalId);
  return { ...row, vendor };
}
operations.post(
  '/',
  asyncHandler(async (req, res) => {
    const value = engagementInput.parse(req.body);
    const result = await workOrderMutation(async (tx) => {
      const { actor, order, authority } = await workAccess(
        tx,
        req,
        'manage',
        true,
      );
      checkRevision(order.revision, value.expectedWorkRevision);
      if (['COMPLETED', 'CANCELLED'].includes(order.status))
        throw new ConflictError('Work order is closed');
      const approval = await lockEligible(
        tx,
        value.approvalId,
        order.propertyId,
        order.request.category,
      );
      const now = new Date();
      if (
        authority &&
        !validAssignment(
          authority,
          actor,
          order.propertyId,
          'VENDOR_MANAGE',
          now,
        )
      )
        throw unavailable();
      if (!approvalValid(approval, value, now) || value.endsAt <= now)
        throw new ConflictError(
          'Vendor approval does not cover the access window',
        );
      if (
        await tx.workOrderVendorEngagement.findFirst({
          where: {
            workOrderId: order.id,
            status: { in: [...openVendorEngagementStatuses] },
          },
          select: { id: true },
        })
      )
        throw new ConflictError(
          'Close or interrupt the current vendor engagement first',
        );
      const row = await tx.workOrderVendorEngagement.create({
        data: {
          workOrderId: order.id,
          approvalId: approval.id,
          vendorReference: approval.vendor.reference,
          vendorDisplayName: approval.vendor.displayName,
          verificationVersion: approval.verificationVersion,
          brief: value.brief,
          startsAt: value.startsAt,
          endsAt: value.endsAt,
        },
        select: engagementSelect,
      });
      await engagementEvent(tx, req, actor.id, row, null, 'PLANNED', {
        approvalId: approval.id,
        startsAt: value.startsAt.toISOString(),
        endsAt: value.endsAt.toISOString(),
      });
      return engagementView(row, false);
    });
    res.status(201).json(result);
  }),
);
operations.post(
  '/:id/actions',
  asyncHandler(async (req, res) => {
    const engagementId = uuid.parse(req.params['id']);
    const value = changeEngagement.parse(req.body);
    res.json(
      await workOrderMutation(async (tx) => {
        const { actor, order, authority, worker } = await workAccess(
          tx,
          req,
          'manage',
          true,
        );
        const row = await tx.workOrderVendorEngagement.findFirst({
          where: { id: engagementId, workOrderId: order.id },
        });
        if (!row) throw unavailable();
        checkRevision(row.revision, value.expectedRevision);
        if (
          !(openVendorEngagementStatuses as readonly string[]).includes(
            row.status,
          )
        )
          throw new ConflictError('Engagement is closed');
        const approval = await lockEligible(
          tx,
          row.approvalId,
          order.propertyId,
          order.request.category,
        );
        const now = new Date();
        if (
          authority &&
          !validAssignment(
            authority,
            actor,
            order.propertyId,
            'VENDOR_MANAGE',
            now,
          )
        )
          throw unavailable();
        const data: Prisma.WorkOrderVendorEngagementUpdateInput = {
          revision: { increment: 1 },
        };
        let details: Prisma.InputJsonObject = {};
        switch (value.action) {
          case 'RESCHEDULE':
            if (
              row.status !== 'PLANNED' ||
              ['COMPLETED', 'CANCELLED'].includes(order.status) ||
              !approvalValid(approval, value, now) ||
              value.endsAt <= now
            )
              throw new ConflictError(
                'Planned vendor approval must cover the new access window',
              );
            data.startsAt = value.startsAt;
            data.endsAt = value.endsAt;
            details = {
              startsAt: value.startsAt.toISOString(),
              endsAt: value.endsAt.toISOString(),
            };
            break;
          case 'DISPATCH': {
            if (
              row.status !== 'PLANNED' ||
              !['SCHEDULED', 'IN_PROGRESS'].includes(order.status) ||
              !order.scheduledStart ||
              !order.scheduledEnd ||
              !order.assignmentId ||
              row.startsAt < order.scheduledStart ||
              row.endsAt > order.scheduledEnd ||
              row.endsAt <= now ||
              !approvalValid(approval, row, now)
            )
              throw new ConflictError(
                'Dispatch requires a current approval and a matching work order schedule',
              );
            if (!worker || approval.startsAt > now)
              throw new ConflictError(
                'An effective approval and eligible internal worker are required',
              );
            let internal;
            try {
              internal = await principal(tx, worker.userId, undefined, true);
            } catch (error) {
              if (error instanceof ForbiddenError)
                throw new ConflictError(
                  'An eligible internal worker is required',
                );
              throw error;
            }
            const dispatchedAt = new Date();
            if (
              !validAssignment(
                worker,
                internal,
                order.propertyId,
                'EXECUTE',
                dispatchedAt,
              ) ||
              !approvalValid(approval, row, dispatchedAt) ||
              row.endsAt <= dispatchedAt ||
              (authority &&
                !validAssignment(
                  authority,
                  actor,
                  order.propertyId,
                  'VENDOR_MANAGE',
                  dispatchedAt,
                ))
            )
              throw new ConflictError('Dispatch authority expired');
            data.status = 'DISPATCHED';
            details = {
              dispatchedAt: dispatchedAt.toISOString(),
              internalAssignmentId: worker.id,
            };
            break;
          }
          case 'RECORD_OUTCOME':
            if (row.status !== 'DISPATCHED')
              throw new ConflictError(
                'Only dispatched work can record an outcome',
              );
            data.status = 'OUTCOME_RECORDED';
            details = { outcome: value.outcome };
            break;
          case 'CLOSE':
            if (row.status !== 'OUTCOME_RECORDED')
              throw new ConflictError('Record the outcome before closure');
            if (!approvalValid(approval, row, now))
              throw new ConflictError(
                'Record the containment decision before closing affected work',
              );
            data.status = 'CLOSED';
            break;
          case 'INTERRUPT':
            if (row.status === 'PLANNED')
              throw new ConflictError('Cancel the plan before dispatch');
            data.status = 'INTERRUPTED';
            details = { reason: value.reason };
            break;
          case 'CANCEL':
            if (row.status !== 'PLANNED')
              throw new ConflictError(
                'Interrupt dispatched work with a containment reason',
              );
            data.status = 'CANCELLED';
            details = { reason: value.reason };
            break;
        }
        const updated = await tx.workOrderVendorEngagement.update({
          where: { id: row.id },
          data,
          select: engagementSelect,
        });
        await engagementEvent(
          tx,
          req,
          actor.id,
          updated,
          row.status,
          value.action,
          details,
        );
        return engagementView(updated, false);
      }),
    );
  }),
);
