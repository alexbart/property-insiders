import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { enrollLocalCredential, selfHosted } from '../src/modules/auth/self-hosted';
import { authorizationService } from '../src/security/authorization-service';

const origin = 'https://auth.example.test';
const password = 'only for the disposable integration fixture';
const api = request(createApp());
const route = '/v1/api/auth';
beforeEach(() => {
  vi.stubEnv('PI_AUTH_PROVIDER', 'local');
  vi.stubEnv('PI_AUTH_ORIGIN', origin);
  vi.stubEnv('UAT_MODE', 'false');
  vi.stubEnv('UAT_PASSWORD_AUTH', 'false');
  vi.stubEnv('VERCEL', '');
});
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  expect(selfHosted()).toBe(true);
  await authorizationService.seedRolesAndPermissions();
  const subject = randomUUID();
  const user = await prisma.user.create({ data: {
    email: subject + '@example.test', supabaseId: subject, status: 'ACTIVE',
    userRoles: { create: { role: { connect: { name: 'TENANT' } } } },
  } });
  await enrollLocalCredential(user.id, subject, password);
  return user;
}

const login = (email: string, secret = password, from = origin) =>
  api.post(route + '/login').set('Origin', from).send({ email, password: secret });
async function session(email: string) {
  const response = await login(email).expect(204);
  const header = response.headers['set-cookie'][0];
  for (const flag of ['__Host-pi_session=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/'])
    expect(header).toContain(flag);
  return header.split(';')[0] as string;
}

it('rejects local frontend authentication requests before hosted handlers run', async () => {
  delete process.env['PI_AUTH_PROVIDER'];
  for (const path of ['/login', '/password/recovery']) {
    await api.post(route + path).set('X-PI-Auth', 'local').send({}).expect(404);
  }
});

it('fails closed outside the clone and keeps hosted login as the default', () => {
  delete process.env['PI_AUTH_PROVIDER'];
  expect(selfHosted()).toBe(false);
  vi.stubEnv('PI_AUTH_PROVIDER', 'local');
  vi.stubEnv('NODE_ENV', 'production');
  expect(selfHosted).toThrow();
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/property_insiders_rehearsal');
  expect(selfHosted).toThrow();
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/property_insiders_auth_clone');
  expect(selfHosted).toThrow();
  vi.stubEnv('PI_AUTH_ORIGIN', 'https://localhost:3443');
  expect(selfHosted()).toBe(true);
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/property_insiders_auth_clone?host=external.example');
  expect(selfHosted).toThrow();
  vi.stubEnv('DATABASE_URL', 'postgresql://localhost/property_insiders_auth_clone');
  vi.stubEnv('UAT_MODE', 'true');
  expect(selfHosted).toThrow();
});

it('binds an existing active profile, enforces RBAC and origin, and revokes logout', async () => {
  const user = await fixture();
  await expect(enrollLocalCredential(user.id, user.supabaseId, password)).rejects.toThrow();
  await login(user.email, password, 'https://other.example.test').expect(403);
  await login(user.email, 'wrong').expect(401);
  const cookie = await session(user.email.toUpperCase());
  const token = cookie.split('=')[1]!;
  const [row] = await prisma.$queryRaw<Array<{ password_hash: string; token_hash: string }>>`
    SELECT password_hash,token_hash FROM pi_auth.credentials JOIN pi_auth.sessions USING(user_id)
    WHERE user_id=${user.id}`;
  expect(row!.password_hash).toMatch(/^\$argon2id\$/);
  expect(row!.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
  const me = () => api.get(route + '/me').set('Cookie', cookie);
  expect((await me().expect(200)).body).toMatchObject({ id: user.id, roles: ['TENANT'] });
  await me().set('Authorization', 'Bearer invalid').expect(401);
  vi.stubEnv('AGREEMENT_ACKNOWLEDGEMENTS_ENABLED', 'true');
  await api.get('/v1/api/finance/garbage-fee/properties').set('Cookie', cookie).expect(403);
  await api.post(route + '/logout').set('Cookie', cookie).expect(403);
  await api.post(route + '/logout').set('Cookie', cookie).set('Origin', origin).expect(204);
  await me().expect(401);
  const logs = await prisma.auditLog.findMany({ where: { entityId: user.id } });
  expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['LOGIN', 'LOGOUT', 'LOCAL_CREDENTIAL_ENROLLED']));
  expect(JSON.stringify(logs)).not.toContain(token);
  expect(JSON.stringify(logs)).not.toContain(password);
});

it('rejects pending and mismatched enrollment and ambiguous email matches', async () => {
  const user = await fixture();
  const second = await prisma.user.create({ data: {
    email: user.email.toUpperCase(), supabaseId: randomUUID(), status: 'PENDING',
  } });
  await expect(enrollLocalCredential(second.id, second.supabaseId, password)).rejects.toThrow();
  await login(user.email).expect(401);
  await prisma.user.update({ where: { id: second.id }, data: { status: 'ACTIVE' } });
  await expect(enrollLocalCredential(second.id, randomUUID(), password)).rejects.toThrow();
});

it('revokes sessions on password replacement and removes stale credentials on email change', async () => {
  const user = await fixture();
  const first = await session(user.email);
  const other = await fixture();
  await prisma.$executeRaw`UPDATE pi_auth.credentials SET password_hash =
    (SELECT password_hash FROM pi_auth.credentials WHERE user_id=${other.id}) WHERE user_id=${user.id}`;
  await api.get(route + '/me').set('Cookie', first).expect(401);
  const second = await session(user.email);
  const email = randomUUID() + '@example.test';
  await prisma.user.update({ where: { id: user.id }, data: { email } });
  await api.get(route + '/me').set('Cookie', second).expect(401);
  await login(email).expect(401);
});

it('denies expired, disabled and rebound accounts without reactivating old sessions', async () => {
  const user = await fixture();
  const expired = await session(user.email);
  await prisma.$executeRaw`UPDATE pi_auth.sessions SET expires_at=now() WHERE user_id=${user.id}`;
  await api.get(route + '/me').set('Cookie', expired).expect(401);
  const valid = await session(user.email);
  await prisma.user.update({ where: { id: user.id }, data: { status: 'INACTIVE' } });
  await login(user.email).expect(401);
  await prisma.user.update({ where: { id: user.id }, data: { status: 'ACTIVE' } });
  await api.get(route + '/me').set('Cookie', valid).expect(401);
  const changed = await session(user.email);
  await prisma.user.update({ where: { id: user.id }, data: { supabaseId: randomUUID() } });
  await api.get(route + '/me').set('Cookie', changed).expect(401);
  await login(user.email).expect(401);
});

it('limits unknown accounts and never delegates recovery to the hosted provider', async () => {
  const email = randomUUID() + '@example.test';
  for (let i = 0; i < 6; i++) await login(email).expect(401);
  await login(email.toUpperCase()).expect(429);
  vi.stubEnv('PI_AUTH_OUTBOX', '');
  await api.post(route + '/password/recovery').set('Origin', origin).send({ email }).expect(404);
});
