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

it('allows only administrators to page filtered audit metadata and excludes stored payloads', async () => {
  await authorizationService.seedRolesAndPermissions();
  const account = async (name: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name } });
    const id = randomUUID();
    return prisma.user.create({ data: { email: id + '@example.test', supabaseId: id, status: 'ACTIVE', userRoles: { create: { roleId: role.id } } } });
  };
  const admin = await account('ADMIN');
  const manager = await account('PROPERTY_MANAGER');
  const correlation = randomUUID();
  for (let i = 0; i < 3; i++) {
    await prisma.auditLog.create({ data: {
      requestId: correlation, userId: admin.id, actorType: 'USER', entity: 'UatAuditFixture',
      action: 'FIXTURE_EVENT', createdAt: new Date(0), metadata: { privateValue: 'SENSITIVE' },
      oldValues: { privateValue: 'SENSITIVE' }, newValues: { privateValue: 'SENSITIVE' },
    } });
  }

  const api = request(createApp());
  const route = '/v1/api/audit-logs';
  const get = (id: string) => api.get(route).set('x-test-user', id);
  await api.get(route).expect(401);
  await get(manager.id).expect(403);
  await get(admin.id).query({ limit: 101 }).expect(400);
  const first = await get(admin.id).query({ requestId: correlation, limit: 2 }).expect(200).expect('Cache-Control', 'private, no-store');
  expect(first.body.rows).toHaveLength(2);
  expect(first.body.rows[0]).toMatchObject({ requestId: correlation, action: 'FIXTURE_EVENT', userId: admin.id });
  expect(first.text).not.toMatch(/SENSITIVE|oldValues|newValues|metadata/);
  const second = await get(admin.id).query({ requestId: correlation, cursor: first.body.nextCursor, limit: 2 }).expect(200);
  expect(second.body.rows).toHaveLength(1);
  expect(second.body.nextCursor).toBeNull();
  const ids = [...first.body.rows, ...second.body.rows].map((row: { id: string }) => row.id);
  expect(new Set(ids).size).toBe(3);
  expect(ids).toEqual([...ids].sort().reverse());
  await get(admin.id).query({ requestId: randomUUID(), cursor: first.body.nextCursor }).expect(404);
});