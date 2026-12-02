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
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: id };
    next();
  },
}));

it('returns the just-written property, building and unit and commits the corresponding audit events', async () => {
  await authorizationService.seedRolesAndPermissions();
  const tag = randomUUID();
  const role = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
  const admin = await prisma.user.create({ data: {
    email: tag + '@example.test', supabaseId: tag, status: 'ACTIVE',
    userRoles: { create: { roleId: role.id } },
  } });
  const api = request(createApp());
  const base = '/v1/api/properties';
  const post = (path: string, body: object) => api.post(path).set('x-test-user', admin.id).send(body);
  const patch = (path: string, body: object) => api.patch(path).set('x-test-user', admin.id).send(body);

  const property = (await post(base, { name: tag, reference: tag }).expect(201)).body;
  const propertyPath = base + '/' + String(property.id);
  const building = (await post(propertyPath + '/buildings', { name: 'Block A', reference: tag }).expect(201)).body;
  const buildingPath = propertyPath + '/buildings/' + String(building.id);
  const unit = (await post(propertyPath + '/units', {
    reference: tag, buildingId: building.id, unitType: 'ONE_BEDROOM', monthlyRent: 14500,
  }).expect(201)).body;
  const unitPath = propertyPath + '/units/' + String(unit.id);
  expect(building.propertyId).toBe(property.id);
  expect(unit).toMatchObject({ propertyId: property.id, buildingId: building.id, status: 'AVAILABLE' });

  expect((await patch(propertyPath, { name: 'Revised property' }).expect(200)).body.name).toBe('Revised property');
  expect((await patch(buildingPath, { name: 'Revised building' }).expect(200)).body.name).toBe('Revised building');
  expect((await patch(unitPath, { name: 'Revised unit' }).expect(200)).body.name).toBe('Revised unit');
  expect((await patch(unitPath + '/status', { status: 'INACTIVE' }).expect(200)).body.status).toBe('INACTIVE');
  expect((await patch(buildingPath + '/status', { status: 'INACTIVE' }).expect(200)).body.status).toBe('INACTIVE');
  expect((await patch(propertyPath + '/status', { status: 'INACTIVE' }).expect(200)).body.status).toBe('INACTIVE');

  expect(await prisma.property.findUnique({ where: { id: String(property.id) } })).toMatchObject({ name: 'Revised property', status: 'INACTIVE' });
  expect(await prisma.building.findUnique({ where: { id: String(building.id) } })).toMatchObject({ name: 'Revised building', status: 'INACTIVE', propertyId: property.id });
  expect(await prisma.unit.findUnique({ where: { id: String(unit.id) } })).toMatchObject({ name: 'Revised unit', status: 'INACTIVE', buildingId: building.id });
  for (const [id, action] of [[property.id, 'PROPERTY_CREATED'], [building.id, 'BUILDING_CREATED'], [unit.id, 'UNIT_CREATED']]) {
    expect(await prisma.auditLog.count({ where: { entityId: String(id), action: String(action), userId: admin.id } })).toBe(1);
  }
});