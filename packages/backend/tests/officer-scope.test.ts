import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const uid = req.header('x-test-user');
    if (!uid) throw new UnauthorizedError();
    req.user = { id: uid, email: '', supabaseId: uid };
    next();
  },
}));

it('scopes officer searches and direct reads to current grants, including expiring administrator exceptions', async () => {
  await authorizationService.seedRolesAndPermissions();
  const account = async (name: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name } });
    const uid = randomUUID();
    return prisma.user.create({ data: { email: uid + '@example.test', supabaseId: uid, userRoles: { create: { roleId: role.id } } } });
  };
  const [admin, officer, otherOfficer] = await Promise.all([account('ADMIN'), account('OPERATIONS_OFFICER'), account('OPERATIONS_OFFICER')]);
  const suffix = randomUUID();
  const [first, second] = await Promise.all([
    prisma.property.create({ data: { reference: randomUUID(), name: 'Ravine-' + suffix, notes: 'Internal only' } }),
    prisma.property.create({ data: { reference: randomUUID(), name: 'Nakuru-' + suffix } }),
  ]);
  const api = request(createApp());
  const base = '/v1/api/admin/officer-scope';
  const owned = '/v1/api/officer/properties';
  const get = (path: string, user = officer.id) => api.get(path).set('x-test-user', user);
  const post = (path: string, body: object, user = admin.id) => api.post(base + path).set('x-test-user', user).send(body);
  await api.get(owned).expect(401);
  await get(owned, admin.id).expect(403);
  expect((await get(owned).expect(200)).body.items).toEqual([]);
  await get('/v1/api/properties/' + first.id).expect(403);
  await get('/v1/api/finance/summary').expect(403);
  await post('/locations', { name: 'Blocked-' + suffix }, officer.id).expect(403);

  const location = (await post('/locations', { name: 'Ravine-' + suffix }).expect(201)).body as { id: string };
  await api.patch(base + '/properties/' + first.id + '/location').set('x-test-user', admin.id).send({ locationId: location.id }).expect(200);
  const body = { userId: officer.id, kind: 'LOCATION', locationId: location.id, reason: 'Branch coverage' };
  await post('/grants', body).expect(201);
  await post('/grants', body).expect(409);
  expect((await get(owned).expect(200)).body.items).toMatchObject([{ id: first.id }]);
  const detail = await get(owned + '/' + first.id).expect(200).expect('Cache-Control', 'private, no-store');
  expect(detail.text).not.toContain('Internal only');
  await get(owned + '/' + first.id, otherOfficer.id).expect(404);
  expect((await get(owned).query({ search: second.reference }).expect(200)).body.items).toEqual([]);
  await get(owned + '/' + second.id).expect(404);

  const exception = { kind: 'PROPERTY_EXCEPTION', userId: officer.id, propertyId: second.id, reason: 'Temporary coverage' };
  await post('/grants', exception).expect(400);
  await post('/grants', { ...exception, expiresAt: new Date(Date.now() - 5000).toISOString() }).expect(409);
  const created = (await post('/grants', { ...exception, expiresAt: new Date(Date.now() + 120000).toISOString() }).expect(201)).body as { id: string };
  await get(owned + '/' + second.id).expect(200);
  await post('/grants/' + created.id + '/revoke', { reason: 'Coverage ended' }).expect(204);
  await get(owned + '/' + second.id).expect(404);
  await prisma.officerScopeGrant.create({ data: {
    userId: officer.id, propertyId: second.id, reason: 'Expired fixture', grantedAt: new Date(0), expiresAt: new Date(1000),
  } });
  await get(owned + '/' + second.id).expect(404);

  await api.patch(base + '/properties/' + first.id + '/location').set('x-test-user', admin.id).send({ locationId: null }).expect(200);
  await get(owned + '/' + first.id).expect(404);
  await get('/v1/api/properties/' + first.id, admin.id).expect(200);
  const audit = await prisma.auditLog.findMany({ where: { entityId: created.id }, select: { action: true, userId: true } });
  expect(audit).toEqual(expect.arrayContaining([
    { userId: admin.id, action: 'OFFICER_SCOPE_GRANTED' }, { userId: admin.id, action: 'OFFICER_SCOPE_REVOKED' },
  ]));
});
