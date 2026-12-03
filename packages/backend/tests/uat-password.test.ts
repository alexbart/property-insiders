import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { hashUatPassword, uatPasswordMode } from '../src/modules/auth/uat-password';

afterEach(() => vi.unstubAllEnvs());

it('requires explicitly enabled development outside Vercel and hashes with a unique salt', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('UAT_MODE', 'true');
  vi.stubEnv('UAT_PASSWORD_AUTH', 'true');
  expect(uatPasswordMode()).toBe(false);
  await request(createApp()).post('/v1/api/users/test-user/uat-password').expect(404);
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('VERCEL', '1');
  expect(uatPasswordMode()).toBe(false);
  await request(createApp()).post('/v1/api/users/test-user/uat-password').expect(404);
  vi.stubEnv('VERCEL', '');
  expect(uatPasswordMode()).toBe(true);
  const first = await hashUatPassword('synthetic integration password');
  const second = await hashUatPassword('synthetic integration password');
  expect(first.hash).not.toBe(second.hash);
  expect(await hashUatPassword('synthetic integration password', first.salt)).toEqual(first);
});

const live = process.env['UAT_PASSWORD_FIXTURE'] === 'true';
it.skipIf(!live)('authenticates the seeded administrator and invalidates a deactivated account and its session', async () => {
  if (new URL(process.env['DATABASE_URL']!).port !== '55445') throw new Error('Use only the disposable UAT Auth fixture port');
  const password = process.env['UAT_ADMIN_PASSWORD'];
  if (!password) throw new Error('Missing disposable admin password');
  const api = request(createApp());
  const login = (email: string, secret: string) => api.post('/v1/api/auth/login').send({ email, password: secret });
  const header = (token: string) => 'Bearer ' + token;
  await api.get('/v1/api/auth/me').expect(401);
  await api.post('/v1/api/auth/password/recovery').send({ email: 'example@example.test' }).expect(404);
  await login('admin@property-insiders.com', 'incorrect').expect(401);
  const admin = await login('admin@property-insiders.com', password).expect(200);
  const access = header(admin.body.accessToken as string);
  const profile = await api.get('/v1/api/auth/me').set('Authorization', access).expect(200);
  expect(profile.body.roles).toContain('ADMIN');
  await api.get('/v1/api/users').set('Authorization', access).expect(200);

  const email = 'uat-test-tenant@example.test';
  const tenantPassword = 'Uat9Pass';
  const fixture = (await api.post('/v1/api/users').set('Authorization', access)
    .send({ email, roles: ['TENANT'] }).expect(201)).body;
  expect(fixture.status).toBe('PENDING');
  const activation = '/v1/api/users/' + String(fixture.id) + '/uat-password';
  await login(email, tenantPassword).expect(401);
  await api.post(activation).send({ password: tenantPassword }).expect(401);
  await api.post(activation).set('Authorization', access).send({ password: tenantPassword.slice(0, -1) }).expect(400);
  await api.post(activation).set('Authorization', access).send({ password: tenantPassword }).expect(204);
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: String(fixture.id), action: 'UAT_PASSWORD_ACTIVATED' } });
  expect(audit).toMatchObject({ oldValues: { status: 'PENDING' }, newValues: { status: 'ACTIVE' } });
  expect(JSON.stringify(audit)).not.toContain(tenantPassword);
  await api.post(activation).set('Authorization', access).send({ password: tenantPassword }).expect(409);
  const tenant = await login(email, tenantPassword).expect(200);
  const tenantAccess = header(tenant.body.accessToken as string);
  await api.get('/v1/api/users').set('Authorization', tenantAccess).expect(403);
  await api.post(activation).set('Authorization', tenantAccess).send({ password: tenantPassword }).expect(403);
  await api.patch('/v1/api/users/' + fixture.id + '/status').set('Authorization', access).send({ status: 'INACTIVE' }).expect(200);
  await api.get('/v1/api/auth/me').set('Authorization', tenantAccess).expect(401);
  await login(email, tenantPassword).expect(401);
  await api.patch('/v1/api/users/' + fixture.id + '/status').set('Authorization', access).send({ status: 'ACTIVE' }).expect(200);
  await api.get('/v1/api/auth/me').set('Authorization', tenantAccess).expect(401);
  await login(email, tenantPassword).expect(200);
  await api.post('/v1/api/auth/logout').set('Authorization', access).expect(204);
  await api.get('/v1/api/auth/me').set('Authorization', access).expect(401);
}, 30000);