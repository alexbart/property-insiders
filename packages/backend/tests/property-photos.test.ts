import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { logger } from '../src/middleware/logger';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: id };
    next();
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('validates and audits uploads and delivers media only to an authorised admin on the correct property', async () => {
  await authorizationService.seedRolesAndPermissions();
  async function account(name: string) {
    const role = await prisma.role.findUniqueOrThrow({ where: { name } });
    const tag = randomUUID();
    return prisma.user.create({ data: {
      email: tag + '@example.test', supabaseId: tag, status: 'ACTIVE', userRoles: { create: { roleId: role.id } },
    } });
  }
  const admin = await account('ADMIN');
  const landlord = await account('LANDLORD');
  const property = await prisma.property.create({ data: { reference: randomUUID(), name: 'Synthetic photo property' } });
  const other = await prisma.property.create({ data: { reference: randomUUID(), name: 'Other synthetic property' } });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAYoz4yIAAAAASUVORK5CYII=', 'base64');
  const api = request(createApp());
  const route = '/v1/api/properties/' + property.id + '/photos';
  const upload = (user: string, body = png) => api.post(route).query({name:'test.png'}).set('x-test-user', user).type('image/png').send(body);
  await api.post(route).expect(401);
  await upload(landlord.id).expect(403);
  await upload(admin.id, Buffer.from('not an image')).expect(400);
  await upload(admin.id, Buffer.alloc(3 * 1024 * 1024 + 1)).expect(413);
  vi.stubEnv('CLOUDINARY_URL', '');
  await upload(admin.id).expect(503);
  vi.stubEnv('CLOUDINARY_URL', 'cloudinary://fixture-key:fixture-secret@uat-photos');
  const provider = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('{}'))
    .mockResolvedValueOnce(new Response(new Uint8Array(png)))
    .mockResolvedValueOnce(new Response('{}'))
    .mockResolvedValueOnce(new Response('{}'));
  vi.stubGlobal('fetch', provider);
  const photo = await upload(admin.id).expect(201);
  expect(photo.body).toMatchObject({ propertyId: property.id, fileName: 'test.png', isPrimary: true });
  const [endpoint, options] = provider.mock.calls[0]!;
  expect(endpoint).toBe('https://api.cloudinary.com/v1_1/uat-photos/image/upload');
  expect((options?.body as FormData).get('type')).toBe('authenticated');
  expect((options?.body as FormData).get('signature')).toMatch(/^[0-9a-f]{64}$/);
  expect(await prisma.auditLog.count({ where: { action: 'PROPERTY_PHOTO_UPLOADED', entityId: property.id } })).toBe(1);
  const url = route + '/' + String(photo.body.id);
  await api.get(url).expect(401);
  await api.get(url).set('x-test-user', landlord.id).expect(403);
  await api.get('/v1/api/properties/' + other.id + '/photos/' + String(photo.body.id)).set('x-test-user', admin.id).expect(404);
  const image = await api.get(url).set('x-test-user', admin.id).expect(200).expect('Cache-Control', 'private, no-store');
  expect(image.body).toEqual(png);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(String(provider.mock.calls[1]?.[0])).toContain('type=authenticated');
  const second = await upload(admin.id).expect(201);
  expect(second.body.isPrimary).toBe(false);
  await api.delete(url).set('x-test-user', landlord.id).expect(403);
  await api.delete(url).set('x-test-user', admin.id).expect(204);
  expect(await prisma.propertyMedia.findUniqueOrThrow({ where: { id: String(second.body.id) } })).toMatchObject({ isPrimary: true });
  expect(await prisma.auditLog.count({ where: { action: 'PROPERTY_PHOTO_REMOVED', entityId: property.id } })).toBe(1);
  await api.get(url).set('x-test-user', admin.id).expect(404);
  expect(provider.mock.calls[3]?.[0]).toBe('https://api.cloudinary.com/v1_1/uat-photos/image/destroy');
  const warnings = vi.spyOn(logger, 'warn');
  try {
    provider.mockResolvedValueOnce(new Response('private upstream details', { status: 401 }));
    await upload(admin.id).expect(502);
    provider.mockRejectedValueOnce(new Error('private connection details', {
      cause: { code: 'ENOTFOUND' },
    }));
    await upload(admin.id).expect(502);
    const diagnostics = warnings.mock.calls.filter((call) => call[1] === 'Cloudinary request failed');
    expect(diagnostics).toEqual([
      [{ requestId: expect.any(String), action: 'upload', failureKind: 'provider_response', providerStatus: 401 }, 'Cloudinary request failed'],
      [{ requestId: expect.any(String), action: 'upload', failureKind: 'transport', transportCode: 'ENOTFOUND' }, 'Cloudinary request failed'],
    ]);
  } finally {
    warnings.mockRestore();
  }
});
