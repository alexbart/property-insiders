import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { authorizeAdmin, authorizePermission, authorizeRole } from '@middleware/authorize';
import { NotFoundError, ConflictError } from '@middleware/error-handler';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';

const id = z.string().min(1).max(128);
const page = z.object({ after: id.optional(), search: z.string().trim().max(100).optional() }).strict();
const expiry = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const reason = z.string().trim().min(1).max(500);
const grantInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('LOCATION'), userId: id, locationId: id, reason, expiresAt: expiry.optional() }).strict(),
  z.object({ kind: z.literal('PROPERTY_EXCEPTION'), userId: id, propertyId: id, reason, expiresAt: expiry }).strict(),
]);
const propertySelect = {
  id: true, reference: true, name: true, classification: true, type: true, status: true,
  officerLocationTag: { select: { location: { select: { id: true, name: true } } } },
} satisfies Prisma.PropertySelect;
function propertySummary({ officerLocationTag, ...property }: Prisma.PropertyGetPayload<{ select: typeof propertySelect }>) {
  return { ...property, officerLocation: officerLocationTag?.location ?? null };
}
const activeOfficer = {
  status: 'ACTIVE', userRoles: { some: { role: { name: RoleName.OPERATIONS_OFFICER } } },
} satisfies Prisma.UserWhereInput;
const audit = (req: Request, action: string, entity: string, entityId: string) =>
  ({ requestId: req.id, userId: req.user!.id, actorType: ActorType.USER, action, entity, entityId });

export function visibleProperties(userId: string, now: Date): Prisma.PropertyWhereInput {
  const grant: Prisma.OfficerScopeGrantWhereInput = {
    userId, revokedAt: null, grantedAt: { lte: now }, user: activeOfficer,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
  return { OR: [
    { officerScopeGrants: { some: grant } },
    { officerLocationTag: { is: { location: { grants: { some: grant } } } } },
  ] };
}

export const officerPropertyRouter = Router();
officerPropertyRouter.use(asyncHandler(authenticate), asyncHandler(authorizeRole(RoleName.OPERATIONS_OFFICER)), asyncHandler(authorizePermission(Permission.OFFICER_PROPERTY_READ)));
officerPropertyRouter.get('/', asyncHandler(async (req, res) => {
  const { after, search } = page.parse(req.query);
  const properties = await prisma.property.findMany({
    where: { AND: [
      visibleProperties(req.user!.id, new Date()),
      after ? { id: { gt: after } } : {},
      search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { reference: { contains: search, mode: 'insensitive' } }] } : {},
    ] },
    select: propertySelect, orderBy: { id: 'asc' }, take: 51,
  });
  const items = properties.slice(0, 50).map(propertySummary);
  res.set('Cache-Control', 'private, no-store').json({ items, next: properties.length > 50 ? items.at(-1)!.id : null });
}));
officerPropertyRouter.get('/:id', asyncHandler(async (req, res) => {
  const property = await prisma.property.findFirst({
    where: { id: id.parse(req.params['id']), AND: [visibleProperties(req.user!.id, new Date())] },
    select: propertySelect,
  });
  if (!property) throw new NotFoundError('Property');
  res.set('Cache-Control', 'private, no-store').json(propertySummary(property));
}));

export const officerScopeAdminRouter = Router();
officerScopeAdminRouter.use(asyncHandler(authenticate), asyncHandler(authorizeAdmin()),
  asyncHandler(authorizePermission(Permission.SYSTEM_ADMIN)));
officerScopeAdminRouter.get('/locations', asyncHandler(async (_req, res) => {
  res.json(await prisma.officerLocation.findMany({ orderBy: { name: 'asc' } }));
}));
officerScopeAdminRouter.post('/locations', asyncHandler(async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(1).max(100) }).strict().parse(req.body);
  const location = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(900102)::text AS lock`;
    if (await tx.officerLocation.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } })) {
      throw new ConflictError('A location with this name already exists');
    }
    const row = await tx.officerLocation.create({ data: { name } });
    await auditService.logInTransaction(tx, { ...audit(req, 'OFFICER_LOCATION_CREATED', 'OfficerLocation', row.id), newValues: { name } });
    return row;
  });
  res.status(201).json(location);
}));
officerScopeAdminRouter.get('/targets', asyncHandler(async (req, res) => {
  const { search } = page.parse(req.query);
  const [properties, officers] = await Promise.all([
    prisma.property.findMany({
      where: search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { reference: { contains: search, mode: 'insensitive' } }] } : {},
      select: propertySelect, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 50,
    }),
    prisma.user.findMany({ where: { ...activeOfficer, ...(search ? { OR: [
      { email: { contains: search, mode: 'insensitive' } }, { fullName: { contains: search, mode: 'insensitive' } },
    ] } : {}) }, select: { id: true, email: true, fullName: true }, orderBy: { email: 'asc' }, take: 50 }),
  ]);
  res.set('Cache-Control', 'private, no-store').json({ properties: properties.map(propertySummary), officers });
}));
officerScopeAdminRouter.patch('/properties/:id/location', asyncHandler(async (req, res) => {
  const propertyId = id.parse(req.params['id']);
  const { locationId } = z.object({ locationId: id.nullable() }).strict().parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM public.properties WHERE id = ${propertyId} FOR UPDATE`;
    const before = await tx.property.findUnique({ where: { id: propertyId }, select: { officerLocationTag: { select: { locationId: true } } } });
    if (!before) throw new NotFoundError('Property');
    if (locationId && !await tx.officerLocation.findUnique({ where: { id: locationId } })) throw new NotFoundError('Location');
    if (locationId) {
      await tx.officerPropertyLocation.upsert({ where: { propertyId }, create: { propertyId, locationId }, update: { locationId } });
    } else {
      await tx.officerPropertyLocation.deleteMany({ where: { propertyId } });
    }
    const row = await tx.property.findUniqueOrThrow({ where: { id: propertyId }, select: propertySelect });
    await auditService.logInTransaction(tx, { ...audit(req, 'PROPERTY_OFFICER_LOCATION_CHANGED', 'Property', propertyId),
      oldValues: { locationId: before.officerLocationTag?.locationId ?? null }, newValues: { locationId } });
    return row;
  });
  res.json(propertySummary(result));
}));
officerScopeAdminRouter.get('/grants/:userId', asyncHandler(async (req, res) => {
  const userId = id.parse(req.params['userId']);
  const { after } = page.parse(req.query);
  const rows = await prisma.officerScopeGrant.findMany({
    where: { userId, ...(after ? { id: { lt: after } } : {}) }, orderBy: { id: 'desc' }, take: 51,
    include: { location: { select: { name: true } }, property: { select: { name: true, reference: true } } },
  });
  const items = rows.slice(0, 50);
  res.set('Cache-Control', 'private, no-store').json({ items, next: rows.length > 50 ? items.at(-1)!.id : null });
}));
officerScopeAdminRouter.post('/grants', asyncHandler(async (req, res) => {
  const input = grantInput.parse(req.body);
  const grant = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM public.users WHERE id = ${input.userId} FOR UPDATE`;
    const officer = await tx.user.findFirst({ where: { id: input.userId, ...activeOfficer }, select: { id: true } });
    if (!officer) throw new NotFoundError('Active Operations Officer');
    const now = new Date();
    if (input.expiresAt && input.expiresAt <= now) throw new ConflictError('Expiry must be in the future');
    const target = input.kind === 'LOCATION' ? { locationId: input.locationId } : { propertyId: input.propertyId };
    if (input.kind === 'LOCATION') {
      if (!await tx.officerLocation.findUnique({ where: { id: input.locationId } })) throw new NotFoundError('Location');
    } else if (!await tx.property.findUnique({ where: { id: input.propertyId }, select: { id: true } })) {
      throw new NotFoundError('Property');
    }
    const existing = await tx.officerScopeGrant.findFirst({
      where: { userId: input.userId, ...target, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { id: true },
    });
    if (existing) throw new ConflictError('An active grant already exists for this target');
    const row = await tx.officerScopeGrant.create({ data: {
      userId: input.userId, ...target, reason: input.reason, grantedAt: now, expiresAt: input.expiresAt ?? null,
    } });
    await auditService.logInTransaction(tx, { ...audit(req, 'OFFICER_SCOPE_GRANTED', 'OfficerScopeGrant', row.id),
      newValues: { userId: row.userId, ...target, kind: input.kind, reason: row.reason, expiresAt: row.expiresAt?.toISOString() ?? null } });
    return row;
  });
  res.status(201).json(grant);
}));
officerScopeAdminRouter.post('/grants/:id/revoke', asyncHandler(async (req, res) => {
  const grantId = id.parse(req.params['id']);
  const input = z.object({ reason }).strict().parse(req.body);
  await prisma.$transaction(async (tx) => {
    const row = await tx.officerScopeGrant.findUnique({ where: { id: grantId }, select: { id: true, userId: true } });
    if (!row) throw new NotFoundError('Scope grant');
    await tx.$queryRaw`SELECT id FROM public.users WHERE id = ${row.userId} FOR UPDATE`;
    const result = await tx.officerScopeGrant.updateMany({ where: { id: grantId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (result.count === 0) throw new ConflictError('Scope grant has already been revoked');
    await auditService.logInTransaction(tx, { ...audit(req, 'OFFICER_SCOPE_REVOKED', 'OfficerScopeGrant', grantId),
      newValues: { userId: row.userId, reason: input.reason } });
  });
  res.status(204).end();
}));
