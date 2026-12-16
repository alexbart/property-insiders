import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const app = request(createApp());
const adminPath = '/v1/api/admin/listings';
const catalogue = '/v1/api/public/listings';
async function actor(role: string) {
  const id = randomUUID();
  const grant = await prisma.role.upsert({
    where: { name: role },
    create: { name: role },
    update: {},
  });
  await prisma.user.create({
    data: {
      id,
      email: id + '@example.test',
      supabaseId: id,
      userRoles: { create: { roleId: grant.id } },
    },
  });
  return id;
}

it('publishes only explicitly approved listings and hides rentals when availability changes', async () => {
  const [admin, manager] = await Promise.all([
    actor('ADMIN'),
    actor('PROPERTY_MANAGER'),
  ]);
  const property = await prisma.property.create({
    data: {
      reference: randomUUID(),
      name: 'Internal property',
      status: 'ACTIVE',
      notes: 'private notes',
      addressLine1: 'private street',
    },
  });
  const land = await prisma.property.create({
    data: {
      reference: randomUUID(),
      name: 'Internal land',
      status: 'ACTIVE',
      type: 'LAND_PARCEL',
    },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference: randomUUID(),
      unitType: 'ONE_BEDROOM',
      status: 'AVAILABLE',
      monthlyRent: '10000',
    },
  });
  const photo = await prisma.propertyMedia.create({
    data: {
      propertyId: property.id,
      storageKey: 'cloudinary:private-test',
      fileName: 'private image.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 20,
    },
  });
  const common = {
    title: 'Public listing title',
    description: 'Customer-facing description',
    area: 'Catalogue fixture area',
    price: '10000',
  };
  const rental = {
    ...common,
    kind: 'RENTAL',
    propertyId: property.id,
    unitId: unit.id,
  };
  const draft = (body: object, user = admin) =>
    app.post(adminPath).set('x-test-user', user).send(body);
  const update = (id: string, action: string, user = admin) =>
    app.post(adminPath + '/' + id + '/' + action).set('x-test-user', user);
  const generalProperty = { ...common, kind: 'PROPERTY', propertyId: property.id };
  await draft(generalProperty, manager).expect(403);
  await draft({ ...generalProperty, propertyId: land.id }).expect(409);
  const generalDraft = (await draft(generalProperty).expect(201)).body;
  await app.get(catalogue + '/' + generalDraft.id).expect(404);
  await update(generalDraft.id, 'publish').expect(200);
  const generalDuplicate = (await draft(generalProperty).expect(201)).body;
  await update(generalDuplicate.id, 'publish').expect(409);
  const generalResults = (await app.get(catalogue).query({ kind: 'PROPERTY' }).expect(200)).body;
  expect(generalResults.listings).toContainEqual(expect.objectContaining({
    id: generalDraft.id, kind: 'PROPERTY', unitType: null, acreage: null,
  }));
  await update(generalDraft.id, 'withdraw').expect(200);
  await app.get(catalogue + '/' + generalDraft.id).expect(404);

  await app.get(adminPath).expect(401);
  await draft(rental, manager).expect(403);
  await draft({ ...rental, propertyId: land.id }).expect(409);
  await draft({
    ...common,
    kind: 'LAND',
    propertyId: land.id,
    acreage: '0.5',
    photoIds: [photo.id],
  }).expect(409);
  const saved = (await draft(rental).expect(201)).body;
  const duplicate = (await draft(rental).expect(201)).body;
  await app.get(catalogue + '/' + saved.id).expect(404);
  await update(saved.id, 'publish', manager).expect(403);

  const spy = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('forced audit failure'));
  try {
    await update(saved.id, 'publish').expect(500);
  } finally {
    spy.mockRestore();
  }
  await app.get(catalogue + '/' + saved.id).expect(404);
  await update(saved.id, 'publish').expect(200);
  await update(duplicate.id, 'publish').expect(409);
  const listing = (await app.get(catalogue + '/' + saved.id).expect(200)).body;
  expect(listing).toEqual({
    ...common,
    price: '10000.00',
    kind: 'RENTAL',
    id: saved.id,
    acreage: null,
    photoIds: [],
    unitType: 'ONE_BEDROOM',
  });
  await app.get(catalogue + '/' + saved.id + '/photos/' + photo.id).expect(404);
  const matches = (
    await app
      .get(catalogue)
      .query({ kind: 'RENTAL', area: 'fixture', maxPrice: '10000' })
      .expect(200)
  ).body;
  expect(matches.listings.map((row: { id: string }) => row.id)).toContain(
    saved.id,
  );

  await prisma.unit.update({
    where: { id: unit.id },
    data: { status: 'OCCUPIED' },
  });
  await app.get(catalogue + '/' + saved.id).expect(404);
  const hidden = (
    await app
      .get(catalogue)
      .query({ kind: 'RENTAL', area: 'fixture' })
      .expect(200)
  ).body;
  expect(hidden.listings.map((row: { id: string }) => row.id)).not.toContain(
    saved.id,
  );

  const parcel = (
    await draft({
      ...common,
      kind: 'LAND',
      propertyId: land.id,
      acreage: '0.5',
    }).expect(201)
  ).body;
  await update(parcel.id, 'publish').expect(200);
  const visible = (await app.get(catalogue + '/' + parcel.id).expect(200)).body;
  expect(visible).toMatchObject({
    kind: 'LAND',
    acreage: '0.5000',
    unitType: null,
  });
  await update(parcel.id, 'withdraw').expect(200);
  await app.get(catalogue + '/' + parcel.id).expect(404);
  expect(
    await prisma.auditLog.count({
      where: { entityId: parcel.id, action: 'PUBLIC_LISTING_WITHDRAWN' },
    }),
  ).toBe(1);
});

it('only delivers selected photos and strips metadata from the public image', async () => {
  const admin = await actor('ADMIN');
  const land = await prisma.property.create({
    data: {
      reference: randomUUID(),
      name: 'Photo test parcel',
      status: 'ACTIVE',
      type: 'LAND_PARCEL',
    },
  });
  const photo = await prisma.propertyMedia.create({
    data: {
      propertyId: land.id,
      storageKey:
        'cloudinary:property-insiders/' + land.id + '/' + randomUUID(),
      fileName: 'parcel.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 300,
    },
  });
  const jpeg = await sharp({
    create: { width: 8, height: 8, channels: 3, background: 'green' },
  })
    .withExif({ IFD0: { Artist: 'Private metadata' } })
    .jpeg()
    .toBuffer();
  expect((await sharp(jpeg).metadata()).exif).toBeDefined();
  const saved = (
    await app
      .post(adminPath)
      .set('x-test-user', admin)
      .send({
        kind: 'LAND',
        propertyId: land.id,
        title: 'Photo fixture parcel',
        area: 'Eldama Ravine',
        description: 'A listing with an approved photo',
        price: '100000',
        acreage: '1.0',
        photoIds: [photo.id],
      })
      .expect(201)
  ).body;
  const url = catalogue + '/' + saved.id + '/photos/' + photo.id;
  await app.get(url).expect(404);
  await app
    .post(adminPath + '/' + saved.id + '/publish')
    .set('x-test-user', admin)
    .expect(200);
  const previous = process.env['CLOUDINARY_URL'];
  process.env['CLOUDINARY_URL'] =
    'cloudinary://synthetic:synthetic@listing-test';
  const upstream = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(new Uint8Array(jpeg)));
  try {
    const response = await app
      .get(url)
      .expect(200)
      .expect('Content-Type', /image\/webp/)
      .expect('Cache-Control', 'private, no-store');
    const metadata = await sharp(response.body as Buffer).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.exif).toBeUndefined();
  } finally {
    upstream.mockRestore();
    if (previous === undefined) delete process.env['CLOUDINARY_URL'];
    else process.env['CLOUDINARY_URL'] = previous;
  }
  const manager = await actor('PROPERTY_MANAGER');
  const replacement = await prisma.propertyMedia.create({
    data: {
      propertyId: land.id,
      storageKey: 'cloudinary:property-insiders/' + land.id + '/' + randomUUID(),
      fileName: 'replacement.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 300,
    },
  });
  const offProperty = await prisma.property.create({
    data: { reference: randomUUID(), name: 'A different parcel' },
  });
  const unrelated = await prisma.propertyMedia.create({
    data: {
      propertyId: offProperty.id,
      storageKey: 'cloudinary:unrelated',
      fileName: 'unrelated.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 300,
    },
  });
  const edit = (ids: string[], expected: string[], user = admin) =>
    app.patch(adminPath + '/' + saved.id + '/photos')
      .set('x-test-user', user).send({ photoIds: ids, expectedPhotoIds: expected });
  await edit([replacement.id], [photo.id], manager).expect(403);
  await edit([unrelated.id], [photo.id]).expect(409);
  await edit([replacement.id, photo.id], [photo.id]).expect(200);
  expect((await app.get(catalogue + '/' + saved.id).expect(200)).body.photoIds)
    .toEqual([replacement.id, photo.id]);
  await edit([], [photo.id]).expect(409);
  await edit([replacement.id], [replacement.id, photo.id]).expect(200);
  await app.get(url).expect(404);
  expect(await prisma.propertyMedia.findUnique({ where: { id: photo.id } })).not.toBeNull();
  expect(await prisma.auditLog.count({
    where: { entityId: saved.id, action: 'PUBLIC_LISTING_PHOTOS_UPDATED' },
  })).toBe(2);
  await app
    .post(adminPath + '/' + saved.id + '/withdraw')
    .set('x-test-user', admin)
    .expect(200);
  await edit([], [replacement.id]).expect(409);
  await app.get(url).expect(404);
});
