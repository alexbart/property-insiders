import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { ActorType } from '../src/modules/audit/audit.types';
import { auditService } from '../src/modules/audit/audit.service';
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
  expect(first.body.rows[0]).toMatchObject({ requestId: correlation, action: 'FIXTURE_EVENT', userId: admin.id, actorRoles: ['ADMIN'], actorDetailsSource: 'CURRENT_PROFILE', ipAddress: null, browserFamily: null, browserMajorVersion: null });
  expect(first.text).not.toMatch(/SENSITIVE|oldValues|newValues|metadata/);
  const second = await get(admin.id).query({ requestId: correlation, cursor: first.body.nextCursor, limit: 2 }).expect(200);
  expect(second.body.rows).toHaveLength(1);
  expect(second.body.nextCursor).toBeNull();
  const ids = [...first.body.rows, ...second.body.rows].map((row: { id: string }) => row.id);
  expect(new Set(ids).size).toBe(3);
  expect(ids).toEqual([...ids].sort().reverse());
  await get(admin.id).query({ requestId: randomUUID(), cursor: first.body.nextCursor }).expect(404);
});
it('preserves the actor name and roles after the profile changes', async () => {
  await authorizationService.seedRolesAndPermissions();
  const role = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
  const id = randomUUID();
  const actor = await prisma.user.create({ data: {
    email: id + '@example.test', supabaseId: id, status: 'ACTIVE', fullName: 'Audit Before',
    userRoles: { create: { roleId: role.id } },
  } });
  const requestId = randomUUID();
  await auditService.log({
    requestId, actorType: ActorType.USER, userId: actor.id, action: 'ACTOR_SNAPSHOT',
    entity: 'AuditFixture', metadata: { privateValue: 'SENSITIVE' },
  });
  await prisma.user.update({ where: { id: actor.id }, data: { fullName: 'Audit After' } });
  const readerId = randomUUID();
  const reader = await prisma.user.create({ data: {
    email: readerId + '@example.test', supabaseId: readerId, status: 'ACTIVE',
    userRoles: { create: { roleId: role.id } },
  } });
  await prisma.userRole.deleteMany({ where: { userId: actor.id } });
  const rows = await request(createApp()).get('/v1/api/audit-logs').set('x-test-user', reader.id)
    .query({ requestId }).expect(200);
  expect(rows.body.rows[0]).toMatchObject({
    actorName: 'Audit Before', actorRoles: ['ADMIN'], actorDetailsSource: 'EVENT', userId: actor.id,
  });
  expect(rows.text).not.toMatch(/SENSITIVE|auditActorSnapshot|Audit After/);
});

it.each([
  ['', '198.51.100.42', '127.0.0.1', 'Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Edge', 131, '', ''],
  ['1', '2001:db8::42', '2001:db8::42', 'Version/18.1 Mobile/15E148 Safari/604.1', 'Safari', 18, '', ''],
  ['1', 'invalid address', null, 'curl/8.0', null, null, '', ''],
  ['', '198.51.100.42', '127.0.0.1', 'FxiOS/130.0 Mobile/15E148 Safari/605.1.15', 'Firefox', 130, '', ''],
  ['', '198.51.100.42', '127.0.0.1', 'HeadlessChrome/143.0.0.0 Safari/537.36', 'Chrome', 143, '', ''],
  ['', '198.51.100.42', '198.51.100.64', 'curl/8.0', null, null, '1', '198.51.100.64'],
  ['', '198.51.100.42', '127.0.0.1', 'curl/8.0', null, null, '1', ''],
  ['', '198.51.100.42', null, 'curl/8.0', null, null, '1', '198.51.100.64, 198.51.100.42'],
  ['', '198.51.100.42', '127.0.0.1', 'curl/8.0', null, null, '', '198.51.100.64'],
  ['1', '198.51.100.42', '198.51.100.42', 'curl/8.0', null, null, '1', '198.51.100.64'],
])('records request audit details (Vercel=%s, header=%s, address=%s, agent=%s)', async (vercel, forwarded, expected, userAgent, browserFamily, browserMajorVersion, localCaddy, caddyIp) => {
  const correlation = randomUUID();
  // The isolated app uses the same middleware as the normal API routes.
  const { requestIdMiddleware } = await import('../src/middleware/request-id');
  const { default: express } = await import('express');
  const api = express();
  api.use(requestIdMiddleware);
  api.post('/audit', (req, res, next) => {
    const params = { requestId: req.id, actorType: ActorType.USER, action: 'AUDIT_IP_TEST', entity: 'AuditLog' };
    void (async () => {
      await auditService.log(params);
      await prisma.$transaction(async (tx) => auditService.logInTransaction(tx, params));
      res.sendStatus(204);
    })().catch(next);
  });
  // Match the IPv4 loopback listener used by the backend behind Caddy.
  const server = api.listen(0, '127.0.0.1');
  vi.stubEnv('VERCEL', vercel);
  vi.stubEnv('AUDIT_TRUST_LOCAL_CADDY', localCaddy);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const event = request(server).post('/audit').set('x-request-id', correlation)
      .set('x-forwarded-for', forwarded).set('user-agent', userAgent);
    if (caddyIp) event.set('x-pi-caddy-client-ip', caddyIp);
    await event.expect(204);
  } finally {
    vi.unstubAllEnvs();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
    }
  }
  const rows = await auditService.findByRequestId(correlation);
  expect(rows).toHaveLength(2);
  for (const event of rows) {
    expect(event).toMatchObject({ ipAddress: expected, browserFamily, browserMajorVersion });
  }
});
