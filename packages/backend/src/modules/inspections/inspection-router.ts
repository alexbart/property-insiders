import {
  type Prisma,
  MaintenanceCategory,
  type InspectionStatus,
  type WorkCapability,
} from '@prisma/client';
import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { prisma } from '@lib/prisma';
import { authenticate } from '@middleware/authenticate';
import { asyncHandler } from '@middleware/async-handler';
import {
  AppError,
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
  principal,
  validAssignment,
} from '../work-orders/work-order-router';

type Tx = Prisma.TransactionClient;
type Actor = Awaited<ReturnType<typeof caller>>;
const uuid = z.string().uuid();
const id = z.string().min(1).max(100);
const code = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{1,64}$/);
const note = z.string().trim().min(1).max(1000);
const revision = z.number().int().min(0).max(2147483646);
const instant = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value));
const window = { startsAt: instant, endsAt: instant };
const items = z
  .array(
    z
      .object({
        key: code,
        label: z.string().trim().min(1).max(200),
        required: z.boolean(),
      })
      .strict(),
  )
  .min(1)
  .max(50)
  .refine(
    (entries) =>
      new Set(entries.map((item) => item.key)).size === entries.length,
    'Checklist item keys must be unique',
  );
const publish = z
  .object({
    templateKey: code,
    version: z.number().int().min(1).max(2147483647),
    title: z.string().trim().min(2).max(150),
    items,
  })
  .strict();
const target = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PROPERTY'), id }).strict(),
  z.object({ type: z.literal('BUILDING'), id }).strict(),
  z.object({ type: z.literal('UNIT'), id }).strict(),
]);
const schedule = z
  .object({
    propertyId: id,
    target,
    templateVersionId: uuid,
    assignmentId: uuid,
    replacesId: uuid.optional(),
    ...window,
  })
  .strict();
const listing = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    cursor: uuid.optional(),
    propertyId: id.optional(),
  })
  .strict();
const timeline = z
  .object({
    limit: listing.shape.limit,
    afterRevision: z.coerce.number().int().min(0).max(2147483647).optional(),
  })
  .strict();
const response = z
  .object({
    condition: z.enum(['SATISFACTORY', 'DEFECT', 'NOT_APPLICABLE']),
    severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    summary: z.string().trim().max(1000).default(''),
    evidenceReference: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_:/.-]{0,199}$/)
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.condition === 'DEFECT' && (!value.severity || !value.summary))
      ctx.addIssue({
        code: 'custom',
        message: 'A defect requires severity and summary',
      });
    if (value.condition !== 'DEFECT' && value.severity)
      ctx.addIssue({
        code: 'custom',
        message: 'Severity applies to defects only',
      });
    if (value.condition === 'NOT_APPLICABLE' && !value.summary)
      ctx.addIssue({
        code: 'custom',
        message: 'Not applicable requires a reason',
      });
  });
const command = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('RESCHEDULE'),
      expectedRevision: revision,
      assignmentId: uuid,
      ...window,
    })
    .strict(),
  z.object({ action: z.literal('START'), expectedRevision: revision }).strict(),
  z
    .object({ action: z.literal('SUBMIT'), expectedRevision: revision })
    .strict(),
  z
    .object({
      action: z.literal('REWORK'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
  z
    .object({ action: z.literal('FINALISE'), expectedRevision: revision })
    .strict(),
  z
    .object({
      action: z.literal('CANCEL'),
      expectedRevision: revision,
      reason: note,
    })
    .strict(),
]);
const referralInput = z
  .object({
    expectedRevision: revision,
    findingId: uuid,
    title: z.string().trim().min(3).max(150),
    description: z.string().trim().min(5).max(4000),
    category: z.nativeEnum(MaintenanceCategory),
  })
  .strict();
const unavailable = () => new NotFoundError('Inspection resource');
const caps = {
  INSPECTION_READ: Permission.INSPECTION_READ,
  INSPECTION_SCHEDULE: Permission.INSPECTION_SCHEDULE,
  INSPECTION_EXECUTE: Permission.INSPECTION_EXECUTE,
  INSPECTION_REVIEW: Permission.INSPECTION_REVIEW,
  INSPECTION_REFER: Permission.INSPECTION_REFER,
} as const satisfies Partial<Record<WorkCapability, Permission>>;
type Capability = keyof typeof caps;
const write = <T>(operation: (tx: Tx) => Promise<T>) =>
  prisma.$transaction(operation, { isolationLevel: 'ReadCommitted' });
const read = <T>(operation: (tx: Tx) => Promise<T>) =>
  prisma.$transaction(operation, { isolationLevel: 'RepeatableRead' });
function admin(actor: Actor) {
  if (!isAdmin(actor) || !can(actor, Permission.INSPECTION_TEMPLATE))
    throw new ForbiddenError();
}
function readScope(actor: Actor, now: Date): Prisma.InspectionWhereInput {
  if (
    !can(actor, Permission.INSPECTION_READ) ||
    !actor.roles.some((role) =>
      [RoleName.ADMIN, RoleName.PROPERTY_MANAGER, RoleName.CARETAKER].includes(
        role,
      ),
    )
  )
    throw new ForbiddenError();
  if (isAdmin(actor)) return {};
  const where = {
    ...effective(actor, now),
    capabilities: {
      hasEvery: ['READ', 'INSPECTION_READ'] satisfies WorkCapability[],
    },
  };
  return {
    OR: [
      ...(actor.roles.includes(RoleName.PROPERTY_MANAGER)
        ? [
            {
              property: {
                operationsAssignments: {
                  some: { ...where, staffRole: 'PROPERTY_MANAGER' as const },
                },
              },
            },
          ]
        : []),
      ...(actor.roles.includes(RoleName.CARETAKER)
        ? [
            {
              assignment: { is: { ...where, staffRole: 'CARETAKER' as const } },
            },
          ]
        : []),
    ],
  };
}
const card = {
  id: true,
  propertyId: true,
  buildingId: true,
  unitId: true,
  assignmentId: true,
  templateVersionId: true,
  replacesId: true,
  startsAt: true,
  endsAt: true,
  status: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
  template: { select: { title: true, templateKey: true, version: true } },
} satisfies Prisma.InspectionSelect;

async function audit(
  tx: Tx,
  req: Request,
  actorId: string,
  entity: string,
  entityId: string,
  kind: string,
  details: Record<string, unknown> = {},
) {
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: actorId,
    actorType: ActorType.USER,
    entity,
    entityId,
    action: kind,
    newValues: details,
  });
}
async function event(
  tx: Tx,
  req: Request,
  actorId: string,
  row: { id: string; revision: number; status: InspectionStatus },
  kind: string,
  previousStatus: InspectionStatus | null,
  details: Prisma.InputJsonObject = {},
) {
  await tx.inspectionEvent.create({
    data: {
      inspectionId: row.id,
      revision: row.revision,
      actorId,
      kind,
      previousStatus,
      status: row.status,
      details,
      correlationId: req.id,
    },
  });
  await audit(tx, req, actorId, 'Inspection', row.id, 'INSPECTION_' + kind, {
    revision: row.revision,
    status: row.status,
  });
}
async function managerCandidate(tx: Tx, actor: Actor, propertyId: string) {
  if (isAdmin(actor) || !actor.roles.includes(RoleName.PROPERTY_MANAGER))
    return null;
  return tx.propertyManagementAssignment.findFirst({
    where: {
      ...effective(actor, new Date()),
      propertyId,
      staffRole: 'PROPERTY_MANAGER',
      capabilities: { hasEvery: ['READ', 'INSPECTION_READ'] },
    },
  });
}
function permit(
  actor: Actor,
  propertyId: string,
  capability: Capability,
  authority: Awaited<ReturnType<typeof lockAssignment>> | null,
) {
  return (
    can(actor, Permission.INSPECTION_READ) &&
    can(actor, caps[capability]) &&
    (isAdmin(actor) ||
      Boolean(
        authority &&
        validAssignment(
          authority,
          actor,
          propertyId,
          'INSPECTION_READ',
          new Date(),
        ) &&
        validAssignment(authority, actor, propertyId, capability, new Date()),
      ))
  );
}
async function lockAssignments(tx: Tx, ids: Array<string | null | undefined>) {
  const result = new Map<string, Awaited<ReturnType<typeof lockAssignment>>>();
  for (const key of [
    ...new Set(ids.filter((value): value is string => Boolean(value))),
  ].sort())
    result.set(key, await lockAssignment(tx, key));
  return result;
}
async function verifyInspector(
  tx: Tx,
  assignment: Awaited<ReturnType<typeof lockAssignment>> | undefined,
  propertyId: string,
  booking: { startsAt: Date; endsAt: Date },
) {
  if (!assignment || assignment.propertyId !== propertyId) throw unavailable();
  let person;
  try {
    person = await principal(tx, assignment.userId, undefined, true);
  } catch (error) {
    if (error instanceof AppError && error.code === 'FORBIDDEN')
      throw new ConflictError('Inspector assignment is unavailable');
    throw error;
  }
  if (
    !validAssignment(
      assignment,
      person,
      propertyId,
      'INSPECTION_READ',
      new Date(),
    ) ||
    !validAssignment(
      assignment,
      person,
      propertyId,
      'INSPECTION_EXECUTE',
      new Date(),
    ) ||
    assignment.startsAt > booking.startsAt ||
    assignment.endsAt < booking.endsAt
  )
    throw new ConflictError(
      'Eligible inspector assignment must cover the schedule',
    );
}
function checkWindow(value: { startsAt: Date; endsAt: Date }) {
  if (value.startsAt >= value.endsAt || value.endsAt <= new Date())
    throw new ConflictError('Inspection window must end in the future');
}
async function location(
  tx: Tx,
  propertyId: string,
  input: z.infer<typeof target>,
) {
  if (input.type === 'PROPERTY') {
    if (
      input.id !== propertyId ||
      !(await tx.property.findUnique({
        where: { id: propertyId },
        select: { id: true },
      }))
    )
      throw unavailable();
    return { propertyId, unitId: null, buildingId: null };
  }
  if (input.type === 'BUILDING') {
    await tx.$queryRaw`SELECT id FROM buildings WHERE id = ${input.id} AND property_id = ${propertyId} FOR SHARE`;
    const row = await tx.building.findFirst({
      where: { id: input.id, propertyId },
      select: { id: true },
    });
    if (!row) throw unavailable();
    return { propertyId, unitId: null, buildingId: row.id };
  }
  await tx.$queryRaw`SELECT id FROM units WHERE id = ${input.id} AND property_id = ${propertyId} FOR SHARE`;
  const unit = await tx.unit.findFirst({
    where: { id: input.id, propertyId },
    select: { id: true, buildingId: true },
  });
  if (!unit) throw unavailable();
  if (unit.buildingId)
    await location(tx, propertyId, { type: 'BUILDING', id: unit.buildingId });
  return { propertyId, unitId: unit.id, buildingId: unit.buildingId };
}
function asTarget(row: {
  propertyId: string;
  buildingId: string | null;
  unitId: string | null;
}): z.infer<typeof target> {
  if (row.unitId) return { type: 'UNIT', id: row.unitId };
  if (row.buildingId) return { type: 'BUILDING', id: row.buildingId };
  return { type: 'PROPERTY', id: row.propertyId };
}
async function mutate(
  tx: Tx,
  req: Request,
  capability: Capability,
  replacement?: string,
) {
  const actor = await caller(tx, req, true);
  const inspectionId = uuid.parse(req.params['id']);
  if (
    !(await tx.inspection.findFirst({
      where: { ...readScope(actor, new Date()), id: inspectionId },
      select: { id: true },
    }))
  )
    throw unavailable();
  await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${inspectionId} FOR UPDATE`;
  const row = await tx.inspection.findUniqueOrThrow({
    where: { id: inspectionId },
    include: { template: { select: { items: true } } },
  });
  const manager = await managerCandidate(tx, actor, row.propertyId);
  const locked = await lockAssignments(tx, [
    row.assignmentId,
    manager?.id,
    replacement,
  ]);
  const inspector = locked.get(row.assignmentId) ?? null;
  const authority =
    capability === 'INSPECTION_EXECUTE' ||
    (actor.roles.includes(RoleName.CARETAKER) && !manager)
      ? inspector
      : manager
        ? (locked.get(manager.id) ?? null)
        : null;
  if (!permit(actor, row.propertyId, capability, authority))
    throw unavailable();
  if (capability === 'INSPECTION_EXECUTE') {
    if (
      !inspector ||
      inspector.userId !== actor.id ||
      !validAssignment(
        inspector,
        actor,
        row.propertyId,
        'INSPECTION_EXECUTE',
        new Date(),
      )
    )
      throw new ForbiddenError(
        'Only the assigned inspector may execute this inspection',
      );
  }
  return { row, actor, locked };
}
function checkRevision(current: number, expected: number) {
  if (current !== expected)
    throw new ConflictError('Inspection revision has changed');
}
async function latestFindings(tx: Tx, inspectionId: string) {
  return tx.$queryRaw<
    Array<{
      id: string;
      itemKey: string;
      revision: number;
      condition: string;
      severity: string | null;
      summary: string;
      createdAt: Date;
    }>
  >`
    SELECT DISTINCT ON ("itemKey") id,"itemKey",revision,condition,severity,summary,"createdAt"
    FROM inspection_finding_revisions WHERE "inspectionId"=${inspectionId}
    ORDER BY "itemKey",revision DESC
  `;
}

export const inspectionRouter = Router();
const templates = Router();
const operations = Router();
for (const router of [templates, operations])
  router.use(asyncHandler(authenticate), (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
inspectionRouter.use('/admin/inspection-templates', templates);
inspectionRouter.use('/operations/inspections', operations);

templates.post(
  '/',
  asyncHandler(async (req, res) => {
    const value = publish.parse(req.body);
    try {
      res.status(201).json(
        await write(async (tx) => {
          const actor = await caller(tx, req, true);
          admin(actor);
          const row = await tx.inspectionTemplateVersion.create({
            data: { ...value, publisherId: actor.id },
          });
          await audit(
            tx,
            req,
            actor.id,
            'InspectionTemplateVersion',
            row.id,
            'INSPECTION_TEMPLATE_PUBLISHED',
            { version: row.version },
          );
          return row;
        }),
      );
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'P2002')
        throw new ConflictError('Template version already exists');
      throw error;
    }
  }),
);
operations.get(
  '/templates',
  asyncHandler(async (req, res) => {
    const q = listing.omit({ propertyId: true }).parse(req.query);
    res.json(
      await read(async (tx) => {
        readScope(await caller(tx, req), new Date());
        const selected = await tx.inspectionTemplateVersion.findMany({
          where: { id: { gt: q.cursor ?? '' } },
          orderBy: { id: 'asc' },
          take: q.limit + 1,
          select: {
            id: true,
            title: true,
            templateKey: true,
            version: true,
            items: true,
            publishedAt: true,
          },
        });
        const more = selected.length > q.limit;
        if (more) selected.pop();
        return {
          items: selected,
          nextCursor: more ? selected.at(-1)!.id : null,
        };
      }),
    );
  }),
);
operations.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = listing.parse(req.query);
    res.json(
      await read(async (tx) => {
        const where = {
          ...readScope(await caller(tx, req), new Date()),
          ...(q.propertyId ? { propertyId: q.propertyId } : {}),
        };
        if (
          q.cursor &&
          !(await tx.inspection.findFirst({
            where: { ...where, id: q.cursor },
            select: { id: true },
          }))
        )
          throw unavailable();
        const selected = await tx.inspection.findMany({
          where,
          select: card,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: q.limit + 1,
          ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        });
        const more = selected.length > q.limit;
        if (more) selected.pop();
        return {
          items: selected,
          nextCursor: more ? selected.at(-1)!.id : null,
        };
      }),
    );
  }),
);
operations.get(
  '/property-options',
  asyncHandler(async (req, res) => {
    const { q } = z.object({ q: z.string().trim().max(100).default('') }).strict().parse(req.query);
    res.json(await read(async (tx) => {
      const actor = await caller(tx, req);
      const scope = readScope(actor, new Date());
      const match = { contains: q, mode: 'insensitive' } as const;
      const properties = await tx.property.findMany({
        where: {
          ...(isAdmin(actor) ? {} : { inspections: { some: scope } }),
          ...(q ? { OR: [{ name: match }, { reference: match }] } : {}),
        },
        select: { id: true, name: true, reference: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: 50,
      });
      return { options: properties.map(({ id, name, reference }) => ({ id, label: name + ' · ' + reference })) };
    }));
  }),
);
operations.get(
  '/eligible-inspectors',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ propertyId: id, ...window })
      .strict()
      .parse(req.query);
    res.json(
      await read(async (tx) => {
        const actor = await caller(tx, req);
        if (
          !permit(
            actor,
            query.propertyId,
            'INSPECTION_SCHEDULE',
            await managerCandidate(tx, actor, query.propertyId),
          )
        )
          throw unavailable();
        checkWindow(query);
        const now = new Date();
        const rows = await tx.$queryRaw<
          Array<{ id: string; name: string | null; staffRole: string }>
        >`
      SELECT a.id,u.full_name AS name,a."staffRole"::text AS "staffRole"
      FROM property_management_assignments a
      JOIN users u ON u.id=a."userId"
      WHERE a."propertyId"=${query.propertyId} AND a."revokedAt" IS NULL
        AND a."startsAt"<=${now} AND a."endsAt">${now}
        AND a."startsAt"<=${query.startsAt} AND a."endsAt">=${query.endsAt}
        AND a.capabilities @> ARRAY['READ','INSPECTION_READ','INSPECTION_EXECUTE']::"WorkCapability"[]
        AND a."identityRevision"=u.maintenance_identity_revision AND u.status='ACTIVE'
        AND EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
          WHERE ur.user_id=u.id AND r.name=a."staffRole"::text)
      ORDER BY u.full_name NULLS LAST,a.id LIMIT 50
    `;
        return { items: rows };
      }),
    );
  }),
);
operations.post(
  '/',
  asyncHandler(async (req, res) => {
    const value = schedule.parse(req.body);
    try {
      const result = await write(async (tx) => {
        const actor = await caller(tx, req, true);
        readScope(actor, new Date());
        const manager = await managerCandidate(tx, actor, value.propertyId);
        const locked = await lockAssignments(tx, [
          manager?.id,
          value.assignmentId,
        ]);
        if (
          !permit(
            actor,
            value.propertyId,
            'INSPECTION_SCHEDULE',
            manager ? (locked.get(manager.id) ?? null) : null,
          )
        )
          throw unavailable();
        checkWindow(value);
        await verifyInspector(
          tx,
          locked.get(value.assignmentId),
          value.propertyId,
          value,
        );
        const scope = await location(tx, value.propertyId, value.target);
        if (
          !(await tx.inspectionTemplateVersion.findUnique({
            where: { id: value.templateVersionId },
            select: { id: true },
          }))
        )
          throw unavailable();
        if (
          value.replacesId &&
          !(await tx.inspection.findFirst({
            where: { id: value.replacesId, status: 'CANCELLED', ...scope },
            select: { id: true },
          }))
        )
          throw new ConflictError(
            'Replacement requires a cancelled inspection of the same target',
          );
        const row = await tx.inspection.create({
          data: {
            ...scope,
            templateVersionId: value.templateVersionId,
            assignmentId: value.assignmentId,
            replacesId: value.replacesId ?? null,
            startsAt: value.startsAt,
            endsAt: value.endsAt,
          },
          select: card,
        });
        await event(tx, req, actor.id, row, 'SCHEDULED', null, {
          assignmentId: row.assignmentId,
          startsAt: row.startsAt.toISOString(),
          endsAt: row.endsAt.toISOString(),
        });
        return row;
      });
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'P2002')
        throw new ConflictError('Inspection already has a replacement');
      throw error;
    }
  }),
);
for (const suffix of ['', '/history', '/findings'] as const) {
  operations.get(
    '/:id' + suffix,
    asyncHandler(async (req, res) => {
      const inspectionId = uuid.parse(req.params['id']);
      res.json(
        await read(async (tx) => {
          const actor = await caller(tx, req);
          const row = await tx.inspection.findFirst({
            where: { ...readScope(actor, new Date()), id: inspectionId },
            select: {
              ...card,
              submitterId: true,
              template: {
                select: {
                  title: true,
                  templateKey: true,
                  version: true,
                  items: true,
                },
              },
            },
          });
          if (!row) throw unavailable();
          if (suffix) {
            const q = timeline.parse(req.query);
            const where = {
              inspectionId,
              revision: { gt: q.afterRevision ?? -1 },
            };
            const result =
              suffix === '/history'
                ? await tx.inspectionEvent.findMany({
                    where,
                    orderBy: { revision: 'asc' },
                    take: q.limit + 1,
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
                  })
                : await tx.inspectionFindingRevision.findMany({
                    where,
                    orderBy: { revision: 'asc' },
                    take: q.limit + 1,
                    select: {
                      id: true,
                      itemKey: true,
                      revision: true,
                      condition: true,
                      severity: true,
                      summary: true,
                      createdAt: true,
                      actorId: isAdmin(actor),
                      evidenceReference: isAdmin(actor),
                    },
                  });
            const more = result.length > q.limit;
            if (more) result.pop();
            return {
              items: result,
              nextRevision: more ? result.at(-1)!.revision : null,
            };
          }
          const { submitterId, ...view } = row;
          const manager = await managerCandidate(tx, actor, row.propertyId);
          const inspector = await tx.propertyManagementAssignment.findUnique({
            where: { id: row.assignmentId },
          });
          const allowedActions: string[] = [];
          const executable =
            inspector?.userId === actor.id &&
            permit(actor, row.propertyId, 'INSPECTION_EXECUTE', inspector);
          if (
            row.status === 'SCHEDULED' &&
            permit(actor, row.propertyId, 'INSPECTION_SCHEDULE', manager)
          )
            allowedActions.push('RESCHEDULE');
          if (row.status === 'SCHEDULED' && executable)
            allowedActions.push('START');
          if (row.status === 'IN_PROGRESS' && executable)
            allowedActions.push('FINDING', 'SUBMIT');
          if (
            row.status === 'SUBMITTED' &&
            submitterId !== actor.id &&
            permit(actor, row.propertyId, 'INSPECTION_REVIEW', manager)
          )
            allowedActions.push('REWORK', 'FINALISE');
          if (
            !['FINALISED', 'CANCELLED'].includes(row.status) &&
            permit(actor, row.propertyId, 'INSPECTION_SCHEDULE', manager)
          )
            allowedActions.push('CANCEL');
          if (
            row.status === 'FINALISED' &&
            permit(actor, row.propertyId, 'INSPECTION_REFER', manager)
          )
            allowedActions.push('REFER');
          return {
            ...view,
            allowedActions,
            findings: await latestFindings(tx, row.id),
          };
        }),
      );
    }),
  );
}
operations.post(
  '/:id/actions',
  asyncHandler(async (req, res) => {
    const value = command.parse(req.body);
    const capability: Capability =
      value.action === 'RESCHEDULE' || value.action === 'CANCEL'
        ? 'INSPECTION_SCHEDULE'
        : value.action === 'START' || value.action === 'SUBMIT'
          ? 'INSPECTION_EXECUTE'
          : 'INSPECTION_REVIEW';
    res.json(
      await write(async (tx) => {
        const { row, actor, locked } = await mutate(
          tx,
          req,
          capability,
          value.action === 'RESCHEDULE' ? value.assignmentId : undefined,
        );
        checkRevision(row.revision, value.expectedRevision);
        if (['FINALISED', 'CANCELLED'].includes(row.status))
          throw new ConflictError('Inspection is closed');
        const data: Prisma.InspectionUncheckedUpdateInput = {
          revision: { increment: 1 },
        };
        let details: Prisma.InputJsonObject = {};
        switch (value.action) {
          case 'RESCHEDULE':
            if (row.status !== 'SCHEDULED')
              throw new ConflictError(
                'Only scheduled inspections can be rescheduled',
              );
            checkWindow(value);
            await verifyInspector(
              tx,
              locked.get(value.assignmentId),
              row.propertyId,
              value,
            );
            data.startsAt = value.startsAt;
            data.endsAt = value.endsAt;
            data.assignmentId = value.assignmentId;
            details = {
              priorAssignmentId: row.assignmentId,
              assignmentId: value.assignmentId,
              startsAt: value.startsAt.toISOString(),
              endsAt: value.endsAt.toISOString(),
            };
            break;
          case 'START': {
            if (row.status !== 'SCHEDULED')
              throw new ConflictError('Inspection must be scheduled');
            let current;
            try {
              current = await location(tx, row.propertyId, asTarget(row));
            } catch (error) {
              if (error instanceof AppError && error.code === 'NOT_FOUND')
                throw new ConflictError(
                  'Target attribution requires administrator review',
                );
              throw error;
            }
            if (current.buildingId !== row.buildingId)
              throw new ConflictError(
                'Target attribution requires administrator review',
              );
            data.status = 'IN_PROGRESS';
            break;
          }
          case 'SUBMIT': {
            if (row.status !== 'IN_PROGRESS')
              throw new ConflictError('Inspection must be in progress');
            const answered = new Set(
              (await latestFindings(tx, row.id)).map(
                (finding) => finding.itemKey,
              ),
            );
            if (
              items
                .parse(row.template.items)
                .some((item) => item.required && !answered.has(item.key))
            )
              throw new ConflictError(
                'Complete all required checklist items before submission',
              );
            data.status = 'SUBMITTED';
            data.submitterId = actor.id;
            break;
          }
          case 'REWORK':
          case 'FINALISE':
            if (row.status !== 'SUBMITTED')
              throw new ConflictError('Inspection must be submitted');
            if (!row.submitterId || row.submitterId === actor.id)
              throw new ForbiddenError('An independent reviewer is required');
            data.status =
              value.action === 'FINALISE' ? 'FINALISED' : 'IN_PROGRESS';
            if (value.action === 'REWORK') {
              details = { reason: value.reason };
              data.submitterId = null;
            }
            break;
          case 'CANCEL':
            data.status = 'CANCELLED';
            details = { reason: value.reason };
            break;
        }
        const updated = await tx.inspection.update({
          where: { id: row.id },
          data,
          select: card,
        });
        await event(
          tx,
          req,
          actor.id,
          updated,
          value.action,
          row.status,
          details,
        );
        return updated;
      }),
    );
  }),
);
operations.post(
  '/:id/findings/:itemKey',
  asyncHandler(async (req, res) => {
    const itemKey = code.parse(req.params['itemKey']);
    const value = z
      .object({ expectedRevision: revision, finding: response })
      .strict()
      .parse(req.body);
    const result = await write(async (tx) => {
      const { row, actor } = await mutate(tx, req, 'INSPECTION_EXECUTE');
      checkRevision(row.revision, value.expectedRevision);
      if (row.status !== 'IN_PROGRESS')
        throw new ConflictError('Inspection must be in progress');
      if (
        !items.parse(row.template.items).some((entry) => entry.key === itemKey)
      )
        throw unavailable();
      const updated = await tx.inspection.update({
        where: { id: row.id },
        data: { revision: { increment: 1 } },
        select: card,
      });
      const finding = await tx.inspectionFindingRevision.create({
        data: {
          ...value.finding,
          severity: value.finding.severity ?? null,
          evidenceReference: value.finding.evidenceReference ?? null,
          itemKey,
          inspectionId: row.id,
          actorId: actor.id,
          revision: updated.revision,
        },
        select: {
          id: true,
          itemKey: true,
          revision: true,
          condition: true,
          severity: true,
          summary: true,
          createdAt: true,
        },
      });
      await event(tx, req, actor.id, updated, 'FINDING_RECORDED', row.status, {
        findingId: finding.id,
        itemKey,
      });
      return { finding, inspectionRevision: updated.revision };
    });
    res.status(201).json(result);
  }),
);
operations.post(
  '/:id/referrals',
  asyncHandler(async (req, res) => {
    const value = referralInput.parse(req.body);
    const result = await write(async (tx) => {
      const { row, actor } = await mutate(tx, req, 'INSPECTION_REFER');
      checkRevision(row.revision, value.expectedRevision);
      if (row.status !== 'FINALISED')
        throw new ConflictError('Only finalised inspections can refer defects');
      const finding = (await latestFindings(tx, row.id)).find(
        (entry) => entry.id === value.findingId,
      );
      if (!finding || finding.condition !== 'DEFECT') throw unavailable();
      const { title, description, category } = value;
      const fingerprint = createHash('sha256')
        .update(JSON.stringify({ title, description, category }))
        .digest('hex');
      const prior = await tx.inspectionMaintenanceReferral.findUnique({
        where: { findingId: finding.id },
        select: {
          id: true,
          request: { select: { id: true, fingerprint: true } },
        },
      });
      if (prior) {
        if (prior.request.fingerprint !== fingerprint)
          throw new ConflictError('Finding already has a different referral');
        return {
          referralId: prior.id,
          requestId: prior.request.id,
          created: false,
        };
      }
      const request = await tx.maintenanceRequest.create({
        data: {
          origin: 'INSPECTION',
          propertyId: row.propertyId,
          unitId: row.unitId,
          buildingId: row.buildingId,
          submitterId: actor.id,
          submissionKey: 'inspection:' + finding.id,
          fingerprint,
          title,
          description,
          category,
        },
      });
      const referral = await tx.inspectionMaintenanceReferral.create({
        data: {
          findingId: finding.id,
          requestId: request.id,
          actorId: actor.id,
        },
      });
      await tx.maintenanceRequestEvent.create({
        data: {
          requestId: request.id,
          revision: 0,
          actorId: actor.id,
          requestCorrelationId: req.id,
          status: 'SUBMITTED',
        },
      });
      await audit(
        tx,
        req,
        actor.id,
        'MaintenanceRequest',
        request.id,
        'MAINTENANCE_SUBMITTED',
        { origin: 'INSPECTION' },
      );
      await audit(
        tx,
        req,
        actor.id,
        'InspectionMaintenanceReferral',
        referral.id,
        'INSPECTION_REFERRED',
        { findingId: finding.id, requestId: request.id },
      );
      return { referralId: referral.id, requestId: request.id, created: true };
    });
    const { created, ...ids } = result;
    res.status(created ? 201 : 200).json(ids);
  }),
);
