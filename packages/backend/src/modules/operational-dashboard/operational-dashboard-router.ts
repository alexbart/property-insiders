import { Prisma, type PropertyManagementAssignment } from '@prisma/client';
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
  ValidationError,
} from '@middleware/error-handler';
import { Permission, RoleName } from '@security/permissions';
import {
  caller,
  can,
  effective,
  isAdmin,
  lockAssignment,
} from '../work-orders/work-order-router';

type Tx = Prisma.TransactionClient;
type Actor = Awaited<ReturnType<typeof caller>>;
const metrics = [
  'maintenance_triage',
  'ready_without_order',
  'ready_convertible',
  'unitless_referrals',
  'workload',
  'work_overdue',
  'completion_review',
  'reassignment',
  'closure_blockers',
  'vendor_open',
  'vendor_review',
  'vendor_overdue',
  'inspection_upcoming',
  'inspection_overdue',
  'inspection_review',
  'unreferred_defects',
] as const;
type Metric = (typeof metrics)[number];
type Domain = 'maintenance' | 'work' | 'vendor' | 'inspection';
const byDomain: Record<Domain, readonly Metric[]> = {
  maintenance: [
    'maintenance_triage',
    'ready_without_order',
    'ready_convertible',
    'unitless_referrals',
  ],
  work: ['workload', 'work_overdue', 'completion_review', 'reassignment'],
  vendor: [
    'vendor_open',
    'vendor_review',
    'vendor_overdue',
    'closure_blockers',
  ],
  inspection: [
    'inspection_upcoming',
    'inspection_overdue',
    'inspection_review',
    'unreferred_defects',
  ],
};
const metricSchema = z.enum(metrics);
const property = z.string().min(1).max(100).optional();
const overviewInput = z.object({ propertyId: property }).strict();
const queueInput = overviewInput
  .extend({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
const unavailable = () => new NotFoundError('Operational dashboard resource');
const changed = () =>
  new ConflictError('Dashboard authority changed. Refresh and try again');
const nonterminal = Prisma.sql`w.status NOT IN ('COMPLETED','CANCELLED')`;
const openVendor = Prisma.sql`v.status IN ('PLANNED','DISPATCHED','OUTCOME_RECORDED')`;

type GrantScope = {
  enabled: boolean;
  properties: string[];
  assigned: string[];
  global: boolean;
};
type DashboardScope = Record<Domain, GrantScope>;
type DashboardRow = {
  id: string;
  propertyId: string;
  status: string;
  sortAt: string;
  dueAt: string | null;
  reviewSince: string | null;
  workOrderId?: string;
  inspectionId?: string;
};

function identity(actor: Actor) {
  return JSON.stringify([
    actor.id,
    actor.maintenanceIdentityRevision,
    [...actor.roles].sort(),
    [...actor.permissions].sort(),
  ]);
}
function assignmentIdentity(row: PropertyManagementAssignment) {
  return JSON.stringify([
    row.id,
    row.userId,
    row.identityRevision,
    row.staffRole,
    row.propertyId,
    row.revokedAt,
    row.startsAt,
    row.endsAt,
    [...row.capabilities].sort(),
  ]);
}
function entry(actor: Actor) {
  if (
    !can(actor, Permission.OPERATIONS_DASHBOARD) ||
    !actor.roles.some((role) =>
      [RoleName.ADMIN, RoleName.PROPERTY_MANAGER, RoleName.CARETAKER].includes(
        role,
      ),
    )
  )
    throw new ForbiddenError();
}
async function getScope(tx: Tx, actor: Actor, asOf: Date, propertyId?: string) {
  const admin = isAdmin(actor);
  if (
    propertyId &&
    admin &&
    !(await tx.property.findUnique({
      where: { id: propertyId },
      select: { id: true },
    }))
  )
    throw unavailable();
  const assignments = admin
    ? []
    : await tx.propertyManagementAssignment.findMany({
        where: {
          ...effective(actor, asOf),
          ...(propertyId ? { propertyId } : {}),
          capabilities: { has: 'READ' },
        },
      });
  const used = new Map<string, PropertyManagementAssignment>();
  function scope(
    allow: boolean,
    accept: (row: PropertyManagementAssignment) => boolean,
  ): GrantScope {
    const matches = allow ? assignments.filter(accept) : [];
    for (const row of matches) used.set(row.id, row);
    return {
      global: allow && admin,
      enabled: allow && (admin || matches.length > 0),
      properties: matches
        .filter((row) => row.staffRole === 'PROPERTY_MANAGER')
        .map((row) => row.propertyId),
      assigned: matches
        .filter((row) => row.staffRole === 'CARETAKER')
        .map((row) => row.id),
    };
  }
  // A caretaker must match the row's current assignee, even when sharing a property.
  const panels: DashboardScope = {
    maintenance: scope(
      admin && can(actor, Permission.MAINTENANCE_READ),
      () => false,
    ),
    work: scope(can(actor, Permission.WORK_ORDER_READ), () => true),
    vendor: scope(
      can(actor, Permission.WORK_ORDER_READ) &&
        (can(actor, Permission.VENDOR_READ) ||
          (!admin && can(actor, Permission.VENDOR_COORDINATE))),
      (row) =>
        row.staffRole === 'CARETAKER'
          ? can(actor, Permission.VENDOR_COORDINATE)
          : can(actor, Permission.VENDOR_READ) &&
            row.capabilities.includes('VENDOR_READ'),
    ),
    inspection: scope(can(actor, Permission.INSPECTION_READ), (row) =>
      row.capabilities.includes('INSPECTION_READ'),
    ),
  };
  if (propertyId && !Object.values(panels).some((panel) => panel.enabled))
    throw unavailable();
  return {
    panels,
    assignments: [...used.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
function whereScope(
  scope: GrantScope,
  propertyColumn: Prisma.Sql,
  assignmentColumn: Prisma.Sql,
  propertyId?: string,
) {
  const restrictions: Prisma.Sql[] = [];
  if (scope.properties.length)
    restrictions.push(
      Prisma.sql`${propertyColumn} IN (${Prisma.join(scope.properties)})`,
    );
  if (scope.assigned.length)
    restrictions.push(
      Prisma.sql`${assignmentColumn} IN (${Prisma.join(scope.assigned)})`,
    );
  const allowed = scope.global
    ? Prisma.sql`TRUE`
    : restrictions.length
      ? Prisma.sql`(${Prisma.join(restrictions, ' OR ')})`
      : Prisma.sql`FALSE`;
  return propertyId
    ? Prisma.sql`${allowed} AND ${propertyColumn}=${propertyId}`
    : allowed;
}
function query(
  metric: Metric,
  panels: DashboardScope,
  asOf: Date,
  propertyId?: string,
) {
  switch (metric) {
    case 'maintenance_triage':
    case 'ready_without_order':
    case 'ready_convertible':
    case 'unitless_referrals': {
      const scope = whereScope(
        panels.maintenance,
        Prisma.sql`m."propertyId"`,
        Prisma.sql`NULL`,
        propertyId,
      );
      const ready = Prisma.sql`m.status='READY_FOR_WORK_ORDER' AND NOT EXISTS (SELECT 1 FROM work_orders w WHERE w."requestId"=m.id)`;
      const predicate =
        metric === 'maintenance_triage'
          ? Prisma.sql`m.status IN ('SUBMITTED','UNDER_REVIEW')`
          : metric === 'unitless_referrals'
            ? Prisma.sql`m.origin='INSPECTION' AND m."unitId" IS NULL`
            : metric === 'ready_convertible'
              ? Prisma.sql`${ready} AND m."unitId" IS NOT NULL`
              : ready;
      return Prisma.sql`SELECT m.id,m."propertyId",m.status::text,m."createdAt" AS "sortAt",
        NULL::timestamptz AS "dueAt",NULL::timestamptz AS "reviewSince"
        FROM maintenance_requests m WHERE ${scope} AND ${predicate}`;
    }
    case 'workload':
    case 'work_overdue':
    case 'completion_review':
    case 'reassignment':
    case 'closure_blockers': {
      const scope = whereScope(
        metric === 'closure_blockers'
          ? { ...panels.vendor, assigned: [] }
          : panels.work,
        Prisma.sql`w."propertyId"`,
        Prisma.sql`w."assignmentId"`,
        propertyId,
      );
      const submitted =
        metric === 'completion_review'
          ? Prisma.sql`(SELECT e."createdAt" FROM work_order_events e
        WHERE e."workOrderId"=w.id AND e.kind='SUBMIT_COMPLETION' ORDER BY e.revision DESC LIMIT 1)`
          : Prisma.sql`NULL::timestamptz`;
      const predicate =
        metric === 'workload'
          ? nonterminal
          : metric === 'work_overdue'
            ? Prisma.sql`w.status IN ('SCHEDULED','IN_PROGRESS') AND w."scheduledEnd"<${asOf}`
            : metric === 'completion_review'
              ? Prisma.sql`w.status='COMPLETION_SUBMITTED'`
              : metric === 'closure_blockers'
                ? Prisma.sql`EXISTS (SELECT 1 FROM work_order_vendor_engagements v WHERE v."workOrderId"=w.id AND ${openVendor})`
                : Prisma.sql`${nonterminal} AND NOT EXISTS (
          SELECT 1 FROM property_management_assignments a JOIN users u ON u.id=a."userId"
          WHERE a.id=w."assignmentId" AND a."propertyId"=w."propertyId"
            AND a."revokedAt" IS NULL AND a."startsAt"<=${asOf} AND a."endsAt">${asOf}
            AND a.capabilities @> ARRAY['READ','EXECUTE']::"WorkCapability"[]
            AND u.status='ACTIVE' AND a."identityRevision"=u.maintenance_identity_revision
            AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
              WHERE ur.user_id=u.id AND r.name=a."staffRole"::text)
        )`;
      return Prisma.sql`SELECT w.id,w."propertyId",w.status::text,w."createdAt" AS "sortAt",
        w."scheduledEnd" AS "dueAt",${submitted} AS "reviewSince"
        FROM work_orders w WHERE ${scope} AND ${predicate}`;
    }
    case 'vendor_open':
    case 'vendor_review':
    case 'vendor_overdue': {
      const scope = whereScope(
        panels.vendor,
        Prisma.sql`w."propertyId"`,
        Prisma.sql`w."assignmentId"`,
        propertyId,
      );
      const predicate =
        metric === 'vendor_open'
          ? openVendor
          : metric === 'vendor_overdue'
            ? Prisma.sql`v.status='DISPATCHED' AND v."endsAt"<${asOf}`
            : Prisma.sql`${openVendor} AND (supplier.status<>'ACTIVE' OR a."revokedAt" IS NOT NULL OR a."endsAt"<=${asOf}
          OR a."verificationVersion"<>supplier."verificationVersion" OR v."verificationVersion"<>a."verificationVersion")`;
      return Prisma.sql`SELECT v.id,w."propertyId",v.status::text,v."createdAt" AS "sortAt",v."endsAt" AS "dueAt",
        NULL::timestamptz AS "reviewSince",w.id AS "workOrderId"
        FROM work_order_vendor_engagements v JOIN work_orders w ON w.id=v."workOrderId"
        JOIN vendor_property_approvals a ON a.id=v."approvalId" JOIN vendors supplier ON supplier.id=a."vendorId"
        WHERE ${scope} AND ${predicate}`;
    }
    case 'inspection_upcoming':
    case 'inspection_overdue':
    case 'inspection_review': {
      const scope = whereScope(
        panels.inspection,
        Prisma.sql`i."propertyId"`,
        Prisma.sql`i."assignmentId"`,
        propertyId,
      );
      const submitted =
        metric === 'inspection_review'
          ? Prisma.sql`(SELECT e."createdAt" FROM inspection_events e
        WHERE e."inspectionId"=i.id AND e.kind='SUBMIT' ORDER BY e.revision DESC LIMIT 1)`
          : Prisma.sql`NULL::timestamptz`;
      const predicate =
        metric === 'inspection_upcoming'
          ? Prisma.sql`i.status='SCHEDULED' AND i."startsAt">=${asOf}`
          : metric === 'inspection_overdue'
            ? Prisma.sql`i.status IN ('SCHEDULED','IN_PROGRESS') AND i."endsAt"<${asOf}`
            : Prisma.sql`i.status='SUBMITTED'`;
      return Prisma.sql`SELECT i.id,i."propertyId",i.status::text,i."startsAt" AS "sortAt",
        i."endsAt" AS "dueAt",${submitted} AS "reviewSince" FROM inspections i WHERE ${scope} AND ${predicate}`;
    }
    case 'unreferred_defects': {
      const scope = whereScope(
        panels.inspection,
        Prisma.sql`i."propertyId"`,
        Prisma.sql`i."assignmentId"`,
        propertyId,
      );
      return Prisma.sql`
        SELECT f.id,f."propertyId",f.condition AS status,f."createdAt" AS "sortAt",
          NULL::timestamptz AS "dueAt",NULL::timestamptz AS "reviewSince",f."inspectionId"
        FROM (
          SELECT DISTINCT ON (f."inspectionId",f."itemKey") f.id,f."inspectionId",i."propertyId",f.condition,f."createdAt"
          FROM inspection_finding_revisions f JOIN inspections i ON i.id=f."inspectionId"
          WHERE i.status='FINALISED' AND ${scope}
          ORDER BY f."inspectionId",f."itemKey",f.revision DESC
        ) f WHERE f.condition='DEFECT'
          AND NOT EXISTS (SELECT 1 FROM inspection_maintenance_referrals r WHERE r."findingId"=f.id)
      `;
    }
  }
}
async function queue(tx: Tx, sql: Prisma.Sql, limit: number, cursor?: string) {
  const [row] = await tx.$queryRaw<
    Array<{
      total: number;
      hasAnchor: boolean;
      items: DashboardRow[];
      byStatus: Record<string, number>;
    }>
  >`
    WITH eligible AS (${sql}),
      anchor AS (SELECT id,"sortAt" FROM eligible WHERE id=${cursor ?? ''}),
      page AS (
        SELECT * FROM eligible
        WHERE ${!cursor} OR ("sortAt",id)>(SELECT "sortAt",id FROM anchor)
        ORDER BY "sortAt",id LIMIT ${limit + 1}
      ),
      counts AS (SELECT status,count(*)::int AS amount FROM eligible GROUP BY status)
    SELECT coalesce((SELECT sum(amount)::int FROM counts),0) AS total,
      coalesce((SELECT jsonb_object_agg(status,amount) FROM counts),'{}'::jsonb) AS "byStatus",
      EXISTS (SELECT 1 FROM anchor) AS "hasAnchor",
      coalesce((SELECT jsonb_agg(page ORDER BY "sortAt",id) FROM page),'[]'::jsonb) AS items
  `;
  if (!row) throw new Error('Dashboard queue did not return a result');
  if (cursor && !row.hasAnchor) throw unavailable();
  const more = row.items.length > limit;
  if (more) row.items.pop();
  return {
    total: row.total,
    byStatus: row.byStatus,
    items: row.items,
    nextCursor: more ? row.items.at(-1)!.id : null,
  };
}
async function authoriseRelease(
  req: Request,
  actor: Actor,
  scope: PropertyManagementAssignment[],
) {
  // Match assignment revocation and replacement locks. Authorise only the already buffered payload.
  await prisma.$transaction(
    async (tx) => {
      const subject = await caller(tx, req, true);
      await tx.$queryRaw`
        SELECT rp.id FROM role_permissions rp
        JOIN user_roles ur ON ur.role_id=rp.role_id WHERE ur.user_id=${subject.id}
        ORDER BY rp.id FOR SHARE OF rp
      `;
      const current = await caller(tx, req);
      if (identity(current) !== identity(actor)) throw changed();
      const locked = [];
      for (const assignment of scope) {
        const row = await lockAssignment(tx, assignment.id);
        if (!row || assignmentIdentity(row) !== assignmentIdentity(assignment))
          throw changed();
        locked.push(row);
      }
      const now = new Date();
      if (
        locked.some(
          (row) =>
            row.revokedAt ||
            row.startsAt > now ||
            row.endsAt <= now ||
            row.identityRevision !== current.maintenanceIdentityRevision,
        )
      )
        throw changed();
    },
    { isolationLevel: 'ReadCommitted' },
  );
}
export const operationalDashboardRouter = Router();
operationalDashboardRouter.use(
  ['/operations/dashboard', '/operations/calendar'],
  asyncHandler(authenticate),
  (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  },
);
for (const detail of [false, true]) {
  operationalDashboardRouter.get(
    '/operations/dashboard' + (detail ? '/queues/:metric' : ''),
    asyncHandler(async (req, res) => {
      const filters = detail
        ? queueInput.parse(req.query)
        : { ...overviewInput.parse(req.query), limit: 3, cursor: undefined };
      const metric = detail ? metricSchema.parse(req.params['metric']) : null;
      const buffered = await prisma.$transaction(
        async (tx) => {
          const asOf = new Date();
          const actor = await caller(tx, req);
          entry(actor);
          const scope = await getScope(tx, actor, asOf, filters.propertyId);
          const panels: Partial<
            Record<
              Domain,
              Partial<Record<Metric, Awaited<ReturnType<typeof queue>>>>
            >
          > = {};
          for (const domain of Object.keys(byDomain) as Domain[]) {
            if (!scope.panels[domain].enabled) continue;
            const applicable = byDomain[domain].filter(
              (key) =>
                (!metric || key === metric) &&
                (key !== 'closure_blockers' ||
                  scope.panels.vendor.global ||
                  scope.panels.vendor.properties.length > 0),
            );
            if (!applicable.length) continue;
            const values: Partial<
              Record<Metric, Awaited<ReturnType<typeof queue>>>
            > = {};
            for (const key of applicable)
              values[key] = await queue(
                tx,
                query(key, scope.panels, asOf, filters.propertyId),
                filters.limit,
                filters.cursor,
              );
            panels[domain] = values;
          }
          if (metric && !Object.keys(panels).length) throw unavailable();
          return {
            payload: { asOf: asOf.toISOString(), panels },
            actor,
            assignments: scope.assignments,
          };
        },
        { isolationLevel: 'RepeatableRead', timeout: 15000 },
      );
      await authoriseRelease(req, buffered.actor, buffered.assignments);
      res.json(buffered.payload);
    }),
  );
}

const calendarKind = z.enum(['work_order', 'inspection']);
const calendarDay = z.string().date();
const calendarInput = z.object({
  from: calendarDay,
  until: calendarDay,
  propertyId: property,
  kind: calendarKind.optional(),
  status: z.enum(['active', 'completed', 'cancelled', 'all']).default('active'),
  cursor: z.string().max(90).optional(),
}).strict();
const calendarCursor = z.tuple([z.string().datetime(), calendarKind, z.string().uuid()]);
const calendarPageSize = 50;

type CalendarRow = {
  id: string;
  kind: z.infer<typeof calendarKind>;
  property: string;
  building: string | null;
  unit: string | null;
  status: string;
  startsAt: Date;
  endsAt: Date;
};

function calendarStatus(
  filter: z.infer<typeof calendarInput>['status'],
  status: Prisma.Sql,
  completed: string,
) {
  switch (filter) {
    case 'active': return Prisma.sql`${status} NOT IN (${completed}, 'CANCELLED')`;
    case 'completed': return Prisma.sql`${status} = ${completed}`;
    case 'cancelled': return Prisma.sql`${status} = 'CANCELLED'`;
    case 'all': return Prisma.sql`TRUE`;
  }
}

operationalDashboardRouter.get('/operations/calendar', asyncHandler(async (req, res) => {
  const input = calendarInput.parse(req.query);
  // Nairobi dates are UTC+03:00. The end of the interval is exclusive.
  const start = new Date(input.from + 'T00:00:00+03:00');
  const end = new Date(input.until + 'T00:00:00+03:00');
  const days = (end.getTime() - start.getTime()) / 86400000;
  if (days < 1 || days > 42) throw new ValidationError('Calendar range must be between 1 and 42 days');
  const cursor = input.cursor ? calendarCursor.parse(input.cursor.split('|')) : undefined;

  const result = await prisma.$transaction(async (tx) => {
    const actor = await caller(tx, req);
    entry(actor);
    const scope = await getScope(tx, actor, new Date(), input.propertyId).catch((error: unknown) => {
      if (error instanceof NotFoundError) return null;
      throw error;
    });
    if (!scope) return { actor, assignments: [], rows: [] as CalendarRow[] };

    const queries: Prisma.Sql[] = [];
    if (input.kind !== 'inspection' && scope.panels.work.enabled) {
      const where = whereScope(scope.panels.work, Prisma.sql`w."propertyId"`, Prisma.sql`w."assignmentId"`, input.propertyId);
      queries.push(Prisma.sql`
        SELECT w.id, 'work_order'::text AS kind, p.name AS property, b.name AS building,
          u.reference AS unit, w.status::text AS status,
          w."scheduledStart" AS "startsAt", w."scheduledEnd" AS "endsAt"
        FROM work_orders w JOIN properties p ON p.id = w."propertyId"
        LEFT JOIN buildings b ON b.id = w."buildingId"
        LEFT JOIN units u ON u.id = w."unitId"
        WHERE ${where} AND w."scheduledStart" < ${end} AND w."scheduledEnd" > ${start}
          AND ${calendarStatus(input.status, Prisma.sql`w.status::text`, 'COMPLETED')}`);
    }
    if (input.kind !== 'work_order' && scope.panels.inspection.enabled) {
      const where = whereScope(scope.panels.inspection, Prisma.sql`i."propertyId"`, Prisma.sql`i."assignmentId"`, input.propertyId);
      queries.push(Prisma.sql`
        SELECT i.id, 'inspection'::text AS kind, p.name AS property, b.name AS building,
          u.reference AS unit, i.status::text AS status, i."startsAt", i."endsAt"
        FROM inspections i JOIN properties p ON p.id = i."propertyId"
        LEFT JOIN buildings b ON b.id = i."buildingId"
        LEFT JOIN units u ON u.id = i."unitId"
        WHERE ${where} AND i."startsAt" < ${end} AND i."endsAt" > ${start}
          AND ${calendarStatus(input.status, Prisma.sql`i.status::text`, 'FINALISED')}`);
    }
    const after = cursor
      ? Prisma.sql`WHERE ("startsAt", kind, id) > (${new Date(cursor[0])}, ${cursor[1]}, ${cursor[2]})`
      : Prisma.empty;
    const rows = queries.length ? await tx.$queryRaw<CalendarRow[]>`
      SELECT * FROM (${Prisma.join(queries, ' UNION ALL ')}) calendar
      ${after}
      ORDER BY "startsAt", kind, id LIMIT ${calendarPageSize + 1}
    ` : [];
    return { actor, assignments: scope.assignments, rows };
  }, { isolationLevel: 'RepeatableRead', timeout: 15000 });

  await authoriseRelease(req, result.actor, result.assignments);
  const items = result.rows.slice(0, calendarPageSize);
  const last = items.at(-1);
  res.json({
    items,
    nextCursor: last && result.rows.length > calendarPageSize
      ? [last.startsAt.toISOString(), last.kind, last.id].join('|')
      : null,
  });
}));
