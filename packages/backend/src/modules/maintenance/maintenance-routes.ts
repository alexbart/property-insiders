import { createHash } from 'node:crypto';
import {
  type Prisma,
  MaintenanceCategory,
  MaintenancePriority,
  MaintenanceStatus,
} from '@prisma/client';
import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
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
import { visibleProperties } from '../officer-scope/scope-routes';
import { caller, effective } from '../work-orders/work-order-router';

type Tx = Prisma.TransactionClient;
const id = z.string().min(1).max(100);
const reason = z.string().trim().min(1).max(1000);
const revision = z.number().int().min(0).max(2147483646);
const submit = z
  .object({
    leaseId: id,
    title: z.string().trim().min(3).max(150),
    description: z.string().trim().min(5).max(4000),
    category: z.nativeEnum(MaintenanceCategory),
  })
  .strict();
const historyQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    afterRevision: z.coerce.number().int().min(0).max(2147483647).optional(),
  })
  .strict();
const listQuery = historyQuery
  .omit({ afterRevision: true })
  .extend({
    cursor: z.string().uuid().optional(),
    status: z.nativeEnum(MaintenanceStatus).optional(),
    propertyId: id.optional(),
    category: z.nativeEnum(MaintenanceCategory).optional(),
    priority: z.nativeEnum(MaintenancePriority).optional(),
    submittedFrom: z.string().date().optional(),
    submittedThrough: z.string().date().optional(),
  })
  .strict()
  .refine(
    (value) =>
      !value.submittedFrom ||
      !value.submittedThrough ||
      value.submittedFrom <= value.submittedThrough,
    'Invalid submission date range',
  );

const include = { unit: true } satisfies Prisma.LeaseInclude;
type Episode = Prisma.LeaseGetPayload<{ include: typeof include }>;
const date = (value: Date) => value.toISOString().slice(0, 10);
const today = () => new Date(nairobiDate(new Date()) + 'T00:00:00Z');

async function access(
  tx: Tx,
  req: Request,
  role: RoleName,
  permission: Permission,
  lockIdentity = false,
) {
  const actor = req.user!;
  if (lockIdentity)
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
  const user = await tx.user.findFirst({
    where: { id: actor.id, supabaseId: actor.supabaseId, status: 'ACTIVE' },
    select: { id: true, maintenanceIdentityRevision: true },
  });
  const grants = await authorizationService.getUserPermissionsInTransaction(
    tx,
    actor.id,
  );
  if (
    !user ||
    !grants.roles.includes(role) ||
    !grants.permissions.includes(permission)
  )
    throw new ForbiddenError();
  return user;
}

async function tenantBinding(tx: Tx, userId: string, lock = false) {
  if (lock)
    await tx.$queryRaw`SELECT id FROM tenants WHERE user_id = ${userId} FOR UPDATE`;
  const tenant = await tx.tenant.findUnique({ where: { userId } });
  if (!tenant) throw new NotFoundError('Maintenance request');
  return tenant;
}

function identityScope(
  tenant: Awaited<ReturnType<typeof tenantBinding>>,
  user: { id: string; maintenanceIdentityRevision: number },
) {
  return {
    origin: 'TENANT' as const,
    tenantId: tenant.id,
    submitterId: user.id,
    bindingRevision: tenant.maintenanceBindingRevision,
    identityRevision: user.maintenanceIdentityRevision,
  };
}

async function eligible(tx: Tx, lease: Episode, day: Date) {
  if (
    lease.status !== 'ACTIVE' ||
    !lease.activatedAt ||
    lease.activatedAt > new Date() ||
    !lease.moveInDate ||
    lease.moveInDate < lease.startDate ||
    lease.moveInDate > day ||
    lease.startDate > day ||
    (lease.endDate && lease.endDate < day) ||
    lease.actualEndDate ||
    lease.terminatedAt ||
    lease.unit.status !== 'OCCUPIED'
  )
    return false;
  const conflicting = await tx.lease.findFirst({
    where: {
      id: { not: lease.id },
      unitId: lease.unitId,
      activatedAt: { not: null },
      startDate: { lte: day },
      status: { in: ['ACTIVE', 'EXPIRED', 'TERMINATED'] },
      AND: [
        { OR: [{ endDate: null }, { endDate: { gte: day } }] },
        { OR: [{ actualEndDate: null }, { actualEndDate: { gte: day } }] },
      ],
    },
    select: { id: true },
  });
  return !conflicting;
}

async function audit(
  tx: Tx,
  req: Request,
  actorId: string,
  row: {
    id: string;
    revision: number;
    status: MaintenanceStatus;
    category: MaintenanceCategory;
    priority: MaintenancePriority;
  },
  previousStatus: MaintenanceStatus | null,
  internalReason: string | null,
  tenantMessage: string | null = null,
) {
  await tx.maintenanceRequestEvent.create({
    data: {
      requestId: row.id,
      revision: row.revision,
      actorId,
      requestCorrelationId: req.id,
      previousStatus,
      status: row.status,
      reason: internalReason,
      tenantMessage,
    },
  });
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: actorId,
    actorType: ActorType.USER,
    entity: 'MaintenanceRequest',
    entityId: row.id,
    action: 'MAINTENANCE_' + row.status,
    newValues: {
      status: row.status,
      revision: row.revision,
      category: row.category,
      priority: row.priority,
    },
  });
}

const selection = {
  origin: true,
  id: true,
  leaseId: true,
  propertyId: true,
  unitId: true,
  unit: { select: { reference: true } },
  buildingId: true,
  title: true,
  description: true,
  category: true,
  priority: true,
  status: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MaintenanceRequestSelect;

function activeContractorEngagement(now: Date): Prisma.WorkOrderVendorEngagementWhereInput {
  return {
    status: 'DISPATCHED',
    startsAt: { lte: now },
    endsAt: { gt: now },
    approval: {
      startsAt: { lte: now },
      endsAt: { gt: now },
      revokedAt: null,
      vendor: { type: 'ORGANISATION', status: 'ACTIVE', phone: { not: null } },
    },
  };
}

async function tenantContractors(tx: Tx, item: { id: string; propertyId: string; category: MaintenanceCategory; status: MaintenanceStatus }, now = new Date()) {
  if (item.status !== 'READY_FOR_WORK_ORDER') return [];
  const rows = await tx.workOrderVendorEngagement.findMany({
    where: {
      AND: [activeContractorEngagement(now), {
        workOrder: { requestId: item.id, propertyId: item.propertyId },
        approval: { propertyId: item.propertyId, category: item.category },
      }],
    },
    select: {
      verificationVersion: true,
      approval: { select: { verificationVersion: true, vendor: {
        select: { displayName: true, phone: true, verificationVersion: true },
      } } },
    },
    orderBy: { createdAt: 'asc' },
    take: 20,
  });
  return rows.flatMap(({ verificationVersion, approval }) => {
    const { displayName, phone } = approval.vendor;
    return phone && approval.verificationVersion === verificationVersion
      && approval.vendor.verificationVersion === verificationVersion
      ? [{ displayName, phone }]
      : [];
  });
}

async function readScope(tx: Tx, req: Request, view: 'tenant' | 'admin' | 'property') {
  if (view === 'admin') {
    await access(tx, req, RoleName.ADMIN, Permission.MAINTENANCE_READ);
    return {};
  }
  if (view === 'tenant') {
    const actor = await access(tx, req, RoleName.TENANT, Permission.MAINTENANCE_OWN);
    return identityScope(await tenantBinding(tx, actor.id), actor);
  }
  const actor = await caller(tx, req);
  if (actor.roles.includes(RoleName.FINANCE_OFFICER) || actor.roles.includes(RoleName.AGENT)) return {};
  const now = new Date();
  const properties: Prisma.MaintenanceRequestWhereInput[] = [];
  if (actor.roles.includes(RoleName.LANDLORD)) {
    const day = today();
    properties.push({ property: { ownershipShares: { some: {
      landlord: { userId: actor.id, status: 'ACTIVE' },
      startDate: { lte: day },
      OR: [{ endDate: null }, { endDate: { gte: day } }],
    } } } });
  }
  if (actor.roles.includes(RoleName.OPERATIONS_OFFICER) && actor.permissions.includes(Permission.OFFICER_PROPERTY_READ))
    properties.push({ property: visibleProperties(actor.id, now) });
  if (actor.roles.some(role => role === RoleName.CARETAKER || role === RoleName.PROPERTY_MANAGER)
    && actor.permissions.includes(Permission.WORK_ORDER_READ)) {
    properties.push({ property: { operationsAssignments: { some: {
      ...effective(actor, now), capabilities: { has: 'READ' },
    } } } });
  }
  if (!properties.length) throw new ForbiddenError();
  return { OR: properties };
}

const propertySummary = {
  id: true, title: true, status: true, category: true, priority: true,
  propertyId: true, property: { select: { name: true } },
  unit: { select: { reference: true } }, createdAt: true,
} satisfies Prisma.MaintenanceRequestSelect;

export const maintenanceRouter = Router();
const tenant = Router();
const admin = Router();
tenant.use(asyncHandler(authenticate), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
admin.use(asyncHandler(authenticate), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
maintenanceRouter.use('/tenant/maintenance', tenant);
maintenanceRouter.use('/admin/maintenance', admin);
const propertyView = Router();
propertyView.use(asyncHandler(authenticate), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
maintenanceRouter.use('/property-maintenance', propertyView);

tenant.get('/notifications', asyncHandler(async (req, res) => {
  const result = await prisma.$transaction(async tx => {
    const actor = await access(tx, req, RoleName.TENANT, Permission.MAINTENANCE_OWN);
    const tenant = await tx.tenant.findUnique({ where: { userId: actor.id } });
    if (tenant?.status !== 'ACTIVE') return { approved: [], dispatched: [] };
    const scope = identityScope(tenant, actor);
    const now = new Date();
    const cutoff = new Date(now.getTime() - 7 * 86400000);
    const [approved, candidates] = await Promise.all([
      tx.maintenanceRequestEvent.findMany({
        where: {
          status: 'APPROVED', createdAt: { gte: cutoff },
          request: { ...scope, status: { in: ['APPROVED', 'READY_FOR_WORK_ORDER'] } },
        },
        select: { requestId: true }, distinct: ['requestId'],
        orderBy: [{ createdAt: 'desc' }, { requestId: 'asc' }], take: 10,
      }),
      tx.maintenanceRequest.findMany({
        where: {
          ...scope, status: 'READY_FOR_WORK_ORDER',
          workOrder: { vendorEngagements: { some: activeContractorEngagement(now) } },
        },
        select: { id: true, propertyId: true, category: true, status: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 10,
      }),
    ]);
    const available = await Promise.all(candidates.map(row => tenantContractors(tx, row, now)));
    return {
      approved: approved.map(row => row.requestId),
      dispatched: candidates.filter((_row, index) => available[index]?.length).map(row => row.id),
    };
  }, { isolationLevel: 'RepeatableRead' });
  res.json(result);
}));

tenant.get(
  '/eligible-tenancies',
  asyncHandler(async (req, res) => {
    const items = await prisma.$transaction(
      async (tx) => {
        const actor = await access(
          tx,
          req,
          RoleName.TENANT,
          Permission.MAINTENANCE_OWN,
        );
        const binding = await tenantBinding(tx, actor.id);
        if (binding.status !== 'ACTIVE') return [];
        const leases = await tx.lease.findMany({
          where: { tenantId: binding.id, status: 'ACTIVE' },
          include,
        });
        const day = today();
        const result = [];
        for (const lease of leases)
          if (await eligible(tx, lease, day))
            result.push({
              id: lease.id,
              reference: lease.reference,
              unitReference: lease.unit.reference,
            });
        return result;
      },
      { isolationLevel: 'RepeatableRead' },
    );
    res.json({ items });
  }),
);

tenant.post(
  '/requests',
  asyncHandler(async (req, res) => {
    const input = submit.parse(req.body);
    const key = z
      .string()
      .trim()
      .min(8)
      .max(100)
      .parse(req.header('Idempotency-Key'));
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex');
    const result = await prisma.$transaction(async (tx) => {
      const actor = await access(
        tx,
        req,
        RoleName.TENANT,
        Permission.MAINTENANCE_OWN,
        true,
      );
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'maintenance:' + actor.id}, 0))`;
      await tx.$queryRaw`SELECT l.id FROM leases l JOIN tenants t ON t.id = l.tenant_id WHERE l.id = ${input.leaseId} AND t.user_id = ${actor.id} FOR UPDATE OF l`;
      const selected = await tx.lease.findFirst({
        where: { id: input.leaseId, tenant: { userId: actor.id } },
        select: { unitId: true },
      });
      if (selected)
        await tx.$queryRaw`SELECT id FROM units WHERE id = ${selected.unitId} FOR UPDATE`;
      const binding = await tenantBinding(tx, actor.id, true);
      const scope = identityScope(binding, actor);
      const existing = await tx.maintenanceRequest.findUnique({
        where: {
          submitterId_submissionKey: {
            submitterId: actor.id,
            submissionKey: key,
          },
        },
        select: {
          ...selection,
          tenantId: true,
          bindingRevision: true,
          identityRevision: true,
          fingerprint: true,
        },
      });
      if (existing) {
        if (
          existing.tenantId !== scope.tenantId ||
          existing.bindingRevision !== scope.bindingRevision ||
          existing.identityRevision !== scope.identityRevision
        )
          throw new NotFoundError('Maintenance request');
        if (existing.fingerprint !== fingerprint)
          throw new ConflictError('Idempotency key has already been used');
        const {
          tenantId: _tenantId,
          bindingRevision: _bindingRevision,
          identityRevision: _identityRevision,
          fingerprint: _fingerprint,
          ...item
        } = existing;
        return { item, created: false };
      }
      const lease = await tx.lease.findFirst({
        where: { id: input.leaseId, tenantId: binding.id },
        include,
      });
      if (!lease) throw new NotFoundError('Eligible tenancy');
      const day = today();
      if (binding.status !== 'ACTIVE' || !(await eligible(tx, lease, day)))
        throw new ConflictError('Tenancy cannot be verified for submission');
      if (
        lease.unit.buildingId &&
        !(await tx.building.findFirst({
          where: {
            id: lease.unit.buildingId,
            propertyId: lease.unit.propertyId,
          },
          select: { id: true },
        }))
      )
        throw new ConflictError(
          'Unit and building attribution is inconsistent',
        );
      const item = await tx.maintenanceRequest.create({
        data: {
          ...input,
          ...scope,
          submissionKey: key,
          fingerprint,
          unitId: lease.unitId,
          propertyId: lease.unit.propertyId,
          buildingId: lease.unit.buildingId,
          episode: {
            businessDate: date(day),
            startDate: date(lease.startDate),
            endDate: lease.endDate && date(lease.endDate),
            moveInDate: date(lease.moveInDate!),
            activatedAt: lease.activatedAt!.toISOString(),
            unitStatus: lease.unit.status,
          },
        },
        select: selection,
      });
      await audit(tx, req, actor.id, item, null, null);
      return { item, created: true };
    });
    res.status(result.created ? 201 : 200).json(result.item);
  }),
);

for (const [router, view] of [
  [tenant, 'tenant'],
  [admin, 'admin'],
  [propertyView, 'property'],
] as const) {
  router.get(
    '/requests',
    asyncHandler(async (req, res) => {
      const query = listQuery.parse(req.query);
      const result = await prisma.$transaction(
        async (tx) => {
          const scope = await readScope(tx, req, view);
          const filters: Prisma.MaintenanceRequestWhereInput = { ...scope };
          if (query.propertyId) filters.propertyId = query.propertyId;
          if (query.status) filters.status = query.status;
          if (query.category) filters.category = query.category;
          if (query.priority) filters.priority = query.priority;
          if (query.submittedFrom || query.submittedThrough) {
            filters.createdAt = {};
            if (query.submittedFrom)
              filters.createdAt.gte = new Date(
                query.submittedFrom + 'T00:00:00+03:00',
              );
            if (query.submittedThrough)
              filters.createdAt.lt = new Date(
                new Date(query.submittedThrough + 'T00:00:00+03:00').getTime() +
                  86400000,
              );
          }
          if (query.cursor) {
            const anchor = await tx.maintenanceRequest.findFirst({
              where: { ...filters, id: query.cursor },
              select: { id: true },
            });
            if (!anchor) throw new NotFoundError('Maintenance request');
          }
          const items = await tx.maintenanceRequest.findMany({
            where: filters,
            select: view === 'property' ? propertySummary : selection,
            take: query.limit + 1,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
          });
          const more = items.length > query.limit;
          if (more) items.pop();
          return { items, nextCursor: more ? items.at(-1)!.id : null };
        },
        { isolationLevel: 'RepeatableRead' },
      );
      res.json(result);
    }),
  );

  for (const history of [false, true]) {
    router.get(
      '/requests/:id' + (history ? '/history' : ''),
      asyncHandler(async (req, res) => {
        const result = await prisma.$transaction(
          async (tx) => {
            const scope = await readScope(tx, req, view);
            const item = await tx.maintenanceRequest.findFirst({
              where: { ...scope, id: id.parse(req.params['id']) },
              select: view === 'property' ? propertySummary : selection,
            });
            if (!item) throw new NotFoundError('Maintenance request');
            if (!history) return view === 'tenant'
              ? { ...item, contractors: await tenantContractors(tx, item) }
              : item;
            const query = historyQuery.parse(req.query);
            const items = await tx.maintenanceRequestEvent.findMany({
              where: {
                requestId: item.id,
                revision: { gt: query.afterRevision ?? -1 },
              },
              select: {
                revision: true,
                previousStatus: true,
                status: true,
                tenantMessage: view !== 'property',
                ...(view === 'admin'
                  ? { reason: true, actorId: true, requestCorrelationId: true }
                  : {}),
                createdAt: true,
              },
              orderBy: { revision: 'asc' },
              take: query.limit + 1,
            });
            const more = items.length > query.limit;
            if (more) items.pop();
            return {
              items,
              nextRevision: more ? items.at(-1)!.revision : null,
            };
          },
          { isolationLevel: 'RepeatableRead' },
        );
        res.json(result);
      }),
    );
  }
}

const rules = {
  cancel: { from: ['SUBMITTED', 'UNDER_REVIEW'], to: 'CANCELLED' },
  review: { from: ['SUBMITTED', 'UNDER_REVIEW'], to: 'UNDER_REVIEW' },
  approve: { from: ['UNDER_REVIEW'], to: 'APPROVED' },
  reject: { from: ['UNDER_REVIEW'], to: 'REJECTED' },
  ready: { from: ['APPROVED'], to: 'READY_FOR_WORK_ORDER' },
} satisfies Record<
  string,
  { from: MaintenanceStatus[]; to: MaintenanceStatus }
>;

for (const action of [
  'cancel',
  'review',
  'approve',
  'reject',
  'ready',
] as const) {
  const own = action === 'cancel';
  const router = own ? tenant : admin;
  const schema = z
    .object({
      expectedRevision: revision,
      reason: reason.optional(),
      tenantMessage: reason.optional(),
      priority: z.nativeEnum(MaintenancePriority).optional(),
      category: z.nativeEnum(MaintenanceCategory).optional(),
    })
    .strict()
    .refine((input) => !own || Boolean(input.reason), {
      message: 'Cancellation reason is required',
      path: ['reason'],
    })
    .refine(
      (input) =>
        action === 'reject'
          ? Boolean(input.tenantMessage)
          : input.tenantMessage === undefined,
      {
        message:
          'Tenant message is required for rejection and allowed only for rejection',
        path: ['tenantMessage'],
      },
    )
    .refine(
      (input) => action === 'review' || (!input.priority && !input.category),
      'Classification is only available during review',
    );
  router.post(
    '/requests/:id/' + action,
    asyncHandler(async (req, res) => {
      const value = schema.parse(req.body);
      const requestId = id.parse(req.params['id']);
      const item = await prisma.$transaction(async (tx) => {
        const actor = await access(
          tx,
          req,
          own ? RoleName.TENANT : RoleName.ADMIN,
          own ? Permission.MAINTENANCE_OWN : Permission.MAINTENANCE_TRIAGE,
          true,
        );
        if (own) {
          const beforeLock = identityScope(
            await tenantBinding(tx, actor.id),
            actor,
          );
          const visible = await tx.maintenanceRequest.findFirst({
            where: { ...beforeLock, id: requestId },
            select: { id: true },
          });
          if (!visible) throw new NotFoundError('Maintenance request');
        }
        await tx.$queryRaw`SELECT id FROM maintenance_requests WHERE id = ${requestId} FOR UPDATE`;
        if (own) {
          const original = await tx.maintenanceRequest.findUnique({
            where: { id: requestId },
            select: { leaseId: true, unitId: true },
          });
          if (original) {
            await tx.$queryRaw`SELECT id FROM leases WHERE id = ${original.leaseId} FOR UPDATE`;
            if (original.unitId) await tx.$queryRaw`SELECT id FROM units WHERE id = ${original.unitId} FOR UPDATE`;
          }
        }
        const binding = own ? await tenantBinding(tx, actor.id, true) : null;
        const scope = binding ? identityScope(binding, actor) : {};
        const current = await tx.maintenanceRequest.findFirst({
          where: { id: requestId, ...scope },
        });
        if (!current) throw new NotFoundError('Maintenance request');
        if (
          binding &&
          (binding.status !== 'ACTIVE' ||
            !current.leaseId ||
            !(await eligible(
              tx,
              await tx.lease.findUniqueOrThrow({
                where: { id: current.leaseId },
                include,
              }),
              today(),
            )))
        )
          throw new ConflictError('Only current tenants may cancel a request');
        const rule = rules[action];
        if (
          current.revision !== value.expectedRevision ||
          !(rule.from as MaintenanceStatus[]).includes(current.status)
        )
          throw new ConflictError('Request revision or status has changed');
        const updated = await tx.maintenanceRequest.update({
          where: { id: requestId },
          data: {
            status: rule.to,
            revision: { increment: 1 },
            ...(value.category ? { category: value.category } : {}),
            ...(value.priority ? { priority: value.priority } : {}),
          },
          select: selection,
        });
        await audit(
          tx,
          req,
          actor.id,
          updated,
          current.status,
          own ? null : (value.reason ?? null),
          own ? (value.reason ?? null) : (value.tenantMessage ?? null),
        );
        return updated;
      });
      res.json(item);
    }),
  );
}
