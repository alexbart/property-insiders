import { Prisma } from '@prisma/client';
import { Router } from 'express';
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
import { auditService } from './audit/audit.service';
import { ActorType } from './audit/audit.types';
import { sendPropertyPhoto } from './properties/property-photos';

const kind = z.enum(['RENTAL', 'LAND', 'PROPERTY']);
const money = z
  .string()
  .regex(/^\d{1,10}(\.\d{1,2})?$/)
  .refine((value) => Number(value) > 0);
const photoIds = z.array(z.string().cuid()).max(8)
  .refine((ids) => new Set(ids).size === ids.length);
const photoUpdate = z.object({
  photoIds,
  expectedPhotoIds: photoIds,
}).strict();

const fields = z.object({
  propertyId: z.string().cuid(),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(3000),
  area: z.string().trim().min(2).max(100),
  price: money,
  photoIds: photoIds.default([]),
});
const draft = z.discriminatedUnion('kind', [
  fields.extend({ kind: z.literal('PROPERTY') }).strict(),
  fields
    .extend({ kind: z.literal('RENTAL'), unitId: z.string().cuid() })
    .strict(),
  fields
    .extend({
      kind: z.literal('LAND'),
      acreage: z
        .string()
        .regex(/^\d{1,8}(\.\d{1,4})?$/)
        .refine((value) => Number(value) > 0),
    })
    .strict(),
]);
const page = z.coerce.number().int().min(1).max(1000).default(1);
const search = z
  .object({
    kind: kind.optional(),
    area: z.string().trim().min(1).max(100).optional(),
    minPrice: money.optional(),
    maxPrice: money.optional(),
    page,
  })
  .strict()
  .refine(
    (v) =>
      !v.minPrice || !v.maxPrice || Number(v.minPrice) <= Number(v.maxPrice),
  );

type PublishedListing = {
  id: string;
  title: string;
  description: string;
  area: string;
  kind: 'RENTAL' | 'LAND' | 'PROPERTY';
  price: string;
  acreage: string | null;
  unitType: string | null;
  photoIds: string[];
};

const publicRows = Prisma.sql`
  SELECT l.id, l.kind::text AS kind, l.title, l.description, l.area, l.price::text AS price,
         l.acreage::text AS acreage, u."unitType"::text AS "unitType",
         ARRAY(SELECT photo.id FROM unnest(l.photo_ids) WITH ORDINALITY selected(id, position)
           JOIN property_media photo ON photo.id = selected.id AND photo.property_id = l.property_id
           ORDER BY selected.position) AS "photoIds"
  FROM public_listings l JOIN properties p ON p.id = l.property_id
  LEFT JOIN units u ON u.id = l.unit_id
  WHERE l.status = 'PUBLISHED' AND p.status = 'ACTIVE' AND (
    (l.kind = 'LAND' AND p.type = 'LAND_PARCEL') OR
    (l.kind = 'PROPERTY' AND p.type <> 'LAND_PARCEL') OR
    (l.kind = 'RENTAL' AND p.type <> 'LAND_PARCEL' AND u.property_id = p.id
      AND u.status = 'AVAILABLE'
      AND NOT EXISTS (SELECT 1 FROM leases le WHERE le.unit_id = u.id AND le.status IN ('ACTIVE','SCHEDULED')))
  )`;

export const publicListings = Router();
publicListings.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
publicListings.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = search.parse(req.query);
    const rows = await prisma.$queryRaw<PublishedListing[]>`
    ${publicRows}
    ${query.kind ? Prisma.sql`AND l.kind::text = ${query.kind}` : Prisma.empty}
    ${query.area ? Prisma.sql`AND strpos(lower(l.area), lower(${query.area})) > 0` : Prisma.empty}
    ${query.minPrice ? Prisma.sql`AND l.price >= ${query.minPrice}::numeric` : Prisma.empty}
    ${query.maxPrice ? Prisma.sql`AND l.price <= ${query.maxPrice}::numeric` : Prisma.empty}
    ORDER BY l.published_at DESC, l.id DESC LIMIT 25 OFFSET ${(query.page - 1) * 24}
  `;
    res.json({ listings: rows.slice(0, 24), hasMore: rows.length > 24 });
  }),
);
export async function getAvailableListing(id: string, client: Prisma.TransactionClient = prisma) {
  const [row] = await client.$queryRaw<
    PublishedListing[]
  >`${publicRows} AND l.id = ${id}`;
  if (!row) throw new NotFoundError('Listing');
  return row;
}
publicListings.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await getAvailableListing(z.string().uuid().parse(req.params['id'])));
  }),
);
publicListings.get(
  '/:id/photos/:photoId',
  asyncHandler(async (req, res) => {
    const row = await getAvailableListing(z.string().uuid().parse(req.params['id']));
    const photoId = z.string().cuid().parse(req.params['photoId']);
    if (!row.photoIds.includes(photoId))
      throw new NotFoundError('Listing photo');
    const photo = await prisma.propertyMedia.findUnique({
      where: { id: photoId },
    });
    if (!photo) throw new NotFoundError('Listing photo');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    await sendPropertyPhoto(res, photo, true);
  }),
);

export const adminListings = Router();
adminListings.use(asyncHandler(authenticate), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
async function checkAdmin(
  tx: Prisma.TransactionClient,
  actor: { id: string; supabaseId: string },
  lock: boolean,
) {
  if (lock)
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
  const user = await tx.user.findFirst({
    where: { id: actor.id, supabaseId: actor.supabaseId, status: 'ACTIVE' },
  });
  const grants = await authorizationService.getUserPermissionsInTransaction(
    tx,
    actor.id,
  );
  if (
    !user ||
    !grants.roles.includes(RoleName.ADMIN) ||
    !grants.permissions.includes(Permission.SYSTEM_ADMIN)
  ) {
    throw new ForbiddenError();
  }
}
async function validateSource(
  tx: Prisma.TransactionClient,
  source: {
    kind: 'RENTAL' | 'LAND' | 'PROPERTY';
    propertyId: string;
    unitId: string | null;
    photoIds: string[];
  },
  publishing: boolean,
) {
  await tx.$queryRaw`SELECT id FROM properties WHERE id = ${source.propertyId} FOR UPDATE`;
  const property = await tx.property.findUnique({
    where: { id: source.propertyId },
  });
  if (
    !property ||
    (source.kind === 'LAND') !== (property.type === 'LAND_PARCEL')
  ) {
    throw new ConflictError('Choose a property that matches the listing type.');
  }
  if (publishing && property.status !== 'ACTIVE')
    throw new ConflictError('The property must be active.');
  if (source.unitId) {
    await tx.$queryRaw`SELECT id FROM units WHERE id = ${source.unitId} FOR UPDATE`;
    const unit = await tx.unit.findFirst({
      where: { id: source.unitId, propertyId: property.id },
    });
    if (!unit)
      throw new ConflictError('The unit must belong to the selected property.');
    if (
      publishing &&
      (unit.status !== 'AVAILABLE' ||
        (await tx.lease.count({
          where: { unitId: unit.id, status: { in: ['ACTIVE', 'SCHEDULED'] } },
        })))
    )
      throw new ConflictError('The unit must be available before publishing.');
  }
  const approved = await tx.propertyMedia.count({
    where: {
      propertyId: property.id,
      id: { in: source.photoIds },
      storageKey: { startsWith: 'cloudinary:' },
    },
  });
  if (approved !== source.photoIds.length)
    throw new ConflictError('Choose uploaded photos from this property.');
}
adminListings.get(
  '/',
  asyncHandler(async (req, res) => {
    const current = page.parse(req.query['page']);
    res.json(
      await prisma.$transaction(async (tx) => {
        await checkAdmin(tx, req.user!, false);
        const rows = await tx.publicListing.findMany({
          skip: (current - 1) * 24,
          take: 25,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        });
        return { listings: rows.slice(0, 24), hasMore: rows.length > 24 };
      }),
    );
  }),
);
adminListings.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = draft.parse(req.body);
    const row = await prisma.$transaction(async (tx) => {
      await checkAdmin(tx, req.user!, true);
      const source = {
        ...input,
        unitId: input.kind === 'RENTAL' ? input.unitId : null,
      };
      await validateSource(tx, source, false);
      const listing = await tx.publicListing.create({ data: source });
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: req.user!.id,
        actorType: ActorType.USER,
        entity: 'PublicListing',
        entityId: listing.id,
        action: 'PUBLIC_LISTING_DRAFTED',
        newValues: { status: listing.status, kind: listing.kind },
      });
      return listing;
    });
    res.status(201).json(row);
  }),
);
adminListings.patch(
  '/:id/photos',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params['id']);
    const input = photoUpdate.parse(req.body);
    const row = await prisma.$transaction(async (tx) => {
      await checkAdmin(tx, req.user!, true);
      await tx.$queryRaw`SELECT id FROM public_listings WHERE id = ${id} FOR UPDATE`;
      const prior = await tx.publicListing.findUnique({ where: { id } });
      if (!prior) throw new NotFoundError('Listing');
      if (prior.status === 'WITHDRAWN')
        throw new ConflictError('Withdrawn listings cannot be edited.');
      const matches = (ids: string[]) =>
        prior.photoIds.length === ids.length && prior.photoIds.every((photo, index) => photo === ids[index]);
      if (matches(input.photoIds)) return prior;
      if (!matches(input.expectedPhotoIds))
        throw new ConflictError('Photos changed since this review opened. Reopen the listing and try again.');
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'property-photo:' + prior.propertyId}, 0))`;
      await validateSource(tx, { ...prior, photoIds: input.photoIds }, false);
      const listing = await tx.publicListing.update({
        where: { id },
        data: { photoIds: input.photoIds },
      });
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: req.user!.id,
        actorType: ActorType.USER,
        entity: 'PublicListing',
        entityId: id,
        action: 'PUBLIC_LISTING_PHOTOS_UPDATED',
        oldValues: { photoIds: prior.photoIds },
        newValues: { photoIds: listing.photoIds },
      });
      return listing;
    }, { timeout: 15_000 });
    res.json(row);
  }),
);
adminListings.post(
  '/:id/:action',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params['id']);
    const action = z.enum(['publish', 'withdraw']).parse(req.params['action']);
    const row = await prisma.$transaction(async (tx) => {
      await checkAdmin(tx, req.user!, true);
      await tx.$queryRaw`SELECT id FROM public_listings WHERE id = ${id} FOR UPDATE`;
      const prior = await tx.publicListing.findUnique({ where: { id } });
      if (!prior) throw new NotFoundError('Listing');
      const status = action === 'publish' ? 'PUBLISHED' : 'WITHDRAWN';
      if (prior.status === status) return prior;
      if (action === 'publish') {
        if (prior.status !== 'DRAFT')
          throw new ConflictError('Only a draft can be published.');
        await validateSource(tx, prior, true);
        const duplicate = await tx.publicListing.findFirst({
          where: {
            status: 'PUBLISHED',
            kind: prior.kind,
            ...(prior.unitId
              ? { unitId: prior.unitId }
              : { propertyId: prior.propertyId }),
          },
        });
        if (duplicate)
          throw new ConflictError(
            'A published listing already exists for this source.',
          );
      }
      const listing = await tx.publicListing.update({
        where: { id },
        data: {
          status,
          ...(status === 'PUBLISHED' ? { publishedAt: new Date() } : {}),
        },
      });
      await auditService.logInTransaction(tx, {
        requestId: req.id,
        userId: req.user!.id,
        actorType: ActorType.USER,
        entity: 'PublicListing',
        entityId: id,
        action: 'PUBLIC_LISTING_' + status,
        oldValues: { status: prior.status },
        newValues: { status },
      });
      return listing;
    });
    res.json(row);
  }),
);
