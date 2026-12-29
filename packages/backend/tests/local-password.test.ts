import { Secret, TOTP } from 'otpauth';
import { deliverNext, enqueuePassword } from '../src/modules/auth/mail-queue';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { authSource, requiresAdminMfa, digest, enrollLocalCredential, selfHosted } from '../src/modules/auth/self-hosted';
import { authorizationService } from '../src/security/authorization-service';
import { getAllRoles, getAllPermissions, getPermissionsForRole, RoleName } from '../src/security/permissions';

const origin = 'https://localhost:3443';
const api = request(createApp());
const root = '/v1/api/auth';
const post = (path: string) => api.post(root + path).set('Origin', origin);
const password = 'test1234';
const replacement = 'test5678';
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pi-mail-'));
  vi.stubEnv('PI_AUTH_DELIVERY', 'outbox');
  vi.stubEnv('PI_AUTH_TEST_RECIPIENT', '');
  vi.stubEnv('PI_AUTH_OUTBOX', dir);
  vi.stubEnv('PI_AUTH_PROVIDER', 'local');
  vi.stubEnv('PI_AUTH_ORIGIN', origin);
  vi.stubEnv('UAT_MODE', 'false');
  vi.stubEnv('UAT_PASSWORD_AUTH', 'false');
  vi.stubEnv('VERCEL', '');
  expect(selfHosted()).toBe(true);
  // Supertest shares one loopback address across otherwise independent suites.
  // Reset only that source counter in the disposable CI database.
  const [target] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  expect(target?.name).toBe('property_insiders_ci');
  await prisma.$executeRaw`DELETE FROM pi_auth.login_limits WHERE bucket IN
    (${digest('source:127.0.0.1')},${digest('source:::ffff:127.0.0.1')},${digest('source:::1')})`;
  await authorizationService.seedRolesAndPermissions();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});
async function profile(role = RoleName.TENANT) {
  const user = await prisma.user.create({ data: {
    email: randomUUID() + '@example.test', supabaseId: randomUUID(), status: 'ACTIVE',
    userRoles: { create: { role: { connect: { name: role } } } },
  } });
  await prisma.$executeRaw`INSERT INTO pi_auth.enrollments(user_id) VALUES (${user.id})`;
  return user;
}
async function issue(email: string, type: 'activation' | 'recovery') {
  const names = new Set(await readdir(dir));
  const response = await post('/password/' + type).send({ email }).expect(202);
  const files = (await readdir(dir)).filter((file) => !names.has(file));
  expect(files).toHaveLength(1);
  const message = JSON.parse(await readFile(join(dir, files[0]!), 'utf8'));
  expect(message.email).toBe(email);
  expect(response.text).not.toContain(message.token);
  return message.token as string;
}
const activate = (token: string) => post('/password/activation/confirm').send({ token, password });
const reset = (token: string) => post('/password/recovery/confirm').send({ token, password: replacement });

function mockResend() {
  vi.stubEnv('PI_AUTH_DELIVERY', 'resend');
  vi.stubEnv('RESEND_API_KEY', 're_fixture');
  vi.stubEnv('PI_AUTH_OUTBOX', '');
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ id: randomUUID() }));
  vi.stubGlobal('fetch', transport);
  return transport;
}

it('delivers both purposes to the enrolled address and keeps the public response generic', async () => {
  const transport = mockResend();
  const { email } = await profile();
  const unknown = await post('/password/activation').send({ email: randomUUID() + '@example.test' }).expect(202);
  await post('/password/recovery').send({ email }).expect(202);
  expect(transport).not.toHaveBeenCalled();
  for (const [index, purpose] of ['activation', 'recovery'].entries()) {
    const response = await post('/password/' + purpose).send({ email: email.toUpperCase() }).expect(202);
    expect(response.body).toEqual(unknown.body);
    expect(response.body.delivery).toBe('email');
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(index + 1));
    const [url, options] = transport.mock.calls[index]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(options?.headers).toMatchObject({ Authorization: 'Bearer re_fixture' });
    const mail = JSON.parse(String(options?.body));
    expect(mail.to).toEqual([email]);
    expect(mail.from).toBe('Property Insiders <noreply@mail.property-insiders.co.ke>');
    expect(mail.subject).toContain(index ? 'Reset your password' : 'Activate your account');
    const token = mail.text.match(/[0-9a-f]{64}/)[0];
    expect(mail.html.split(token)).toHaveLength(2);
    expect(mail.html).toContain('propertyinsiders_mogp0s.jpg');
    expect(mail.html).toContain('15 minutes');
    expect(mail.html).toContain(index ? 'Reset your password' : 'Activate your account');
    expect(mail.html).not.toContain('{{');
    expect(mail.subject).not.toContain(token);
    expect(response.text).not.toContain(token);
    await post('/password/' + purpose + '/confirm').send({ token, password: index ? replacement : password }).expect(204);
  }
  await post('/login').send({ email, password: replacement }).expect(204);
  expect(await readdir(dir)).toEqual([]);
});

it('fails closed on missing credentials and restricts rehearsal recipients', async () => {
  const transport = mockResend();
  const { email } = await profile();
  vi.stubEnv('RESEND_API_KEY', '');
  await post('/password/activation').send({ email }).expect(503);
  vi.stubEnv('RESEND_API_KEY', 're_fixture');
  vi.stubEnv('PI_AUTH_TEST_RECIPIENT', 'other@example.test');
  await post('/password/activation').send({ email }).expect(202);
  expect(transport).not.toHaveBeenCalled();
});

it('retries transient errors idempotently and invalidates rejected codes', async () => {
  const transport = mockResend();
  const { email, id } = await profile();
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await post('/password/activation').send({ email }).expect(202);
  await vi.waitFor(async () => {
    expect(transport).toHaveBeenCalledTimes(2);
    const rows = await prisma.$queryRaw`SELECT user_id FROM pi_auth.enrollments WHERE user_id=${id} AND token_hash IS NOT NULL`;
    expect(rows).toEqual([]);
  }, { timeout: 4000 });
  expect(transport.mock.calls[0]?.[1]?.headers).toEqual(transport.mock.calls[1]?.[1]?.headers);
  expect(transport.mock.calls[0]?.[1]?.body).toEqual(transport.mock.calls[1]?.[1]?.body);
});

it('activates once, replaces tokens, rejects replay, and invalidates sessions on recovery', async () => {
  const { id, email } = await profile();
  await api.post(root + '/password/activation').send({ email }).expect(403);
  await post('/password/recovery').send({ email: randomUUID() + '@example.test' }).expect(202);
  await post('/password/activation').send({ email: randomUUID() + '@example.test' }).expect(202);
  expect(await readdir(dir)).toHaveLength(0);
  const old = await issue(email, 'activation');
  const token = await issue(email, 'activation');
  await post('/password/activation/confirm').send({ token, password: '1234567' }).expect(400);
  await activate(old).expect(400);
  await reset(token).expect(400);
  const [stored] = await prisma.$queryRaw<Array<{ token_hash: string }>>`
    SELECT token_hash FROM pi_auth.enrollments WHERE user_id=${id}`;
  expect(stored!.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
  const pair = await Promise.all([activate(token), activate(token)]);
  expect(pair.map((r) => r.status).sort()).toEqual([204, 400]);
  const login = await post('/login').send({ email, password }).expect(204);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  await api.get(root + '/me').set('Cookie', cookie).expect(200);
  const recovery = await issue(email, 'recovery');
  await activate(recovery).expect(400);
  await reset(recovery).expect(204);
  await reset(recovery).expect(400);
  await api.get(root + '/me').set('Cookie', cookie).expect(401);
  await post('/login').send({ email, password }).expect(401);
  await post('/login').send({ email, password: replacement }).expect(204);
  const logs = JSON.stringify(await prisma.auditLog.findMany({ where: { entityId: id } }));
  expect(logs).toContain('PASSWORD_ACTIVATED');
  expect(logs).toContain('PASSWORD_RESET');
  for (const secret of [token, recovery, password, replacement]) expect(logs).not.toContain(secret);
});

it('rejects expired challenges and invalidates them across deactivation', async () => {
  const user = await profile();
  const expired = await issue(user.email, 'activation');
  await prisma.$executeRaw`UPDATE pi_auth.enrollments SET expires_at=now() WHERE user_id=${user.id}`;
  await activate(expired).expect(400);
  const link = await issue(user.email, 'activation');
  for (const status of ['INACTIVE', 'ACTIVE'] as const) {
    await prisma.user.update({ where: { id: user.id }, data: { status } });
  }
  await activate(link).expect(400);
  await issue(user.email, 'activation');
  await post('/password/activation').send({ email: user.email }).expect(429);
});

it('does not issue an administrator session until the initial password is replaced', async () => {
  const { id, email, supabaseId } = await profile(RoleName.ADMIN);
  await enrollLocalCredential(id, supabaseId, password);
  await prisma.$executeRaw`UPDATE pi_auth.credentials SET must_rotate=true WHERE user_id=${id}`;
  const blocked = await post('/login').send({ email, password }).expect(403);
  expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  expect(blocked.headers['set-cookie']).toBeUndefined();
  await post('/login').send({ email, password, newPassword: password }).expect(403);
  const ok = await post('/login').send({ email, password, newPassword: replacement }).expect(204);
  const me = await api.get(root + '/me').set('Cookie', ok.headers['set-cookie'][0].split(';')[0]).expect(200);
  expect(me.body.roles).toEqual(['ADMIN']);
  await post('/login').send({ email, password }).expect(401);
  await post('/login').send({ email, password: replacement }).expect(204);
});

it('returns exactly the permitted actions for every role after local sign-in', async () => {
  for (const role of getAllRoles()) {
    const user = await profile(role);
    await enrollLocalCredential(user.id, user.supabaseId, password);
    const login = await post('/login').send({ email: user.email, password }).expect(204);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    const me = await api.get(root + '/me').set('Cookie', cookie).expect(200);
    expect(me.body.roles).toEqual([role]);
    const expected = new Set(getPermissionsForRole(role));
    expect(new Set(me.body.permissions)).toEqual(expected);
    await api.get('/v1/api/dashboard/summary').set('Cookie', cookie)
      .expect(expected.has('dashboard:read') ? 200 : 403);
    if (role === RoleName.OPERATIONS_OFFICER) {
      await api.get('/v1/api/officer/properties').set('Cookie', cookie).expect(200);
    }
    for (const permission of getAllPermissions()) {
      expect(me.body.permissions.includes(permission)).toBe(expected.has(permission));
    }
  }
}, 30000);

it('requires a fresh TOTP for an administrator and rejects a replay', async () => {
  const admin = await profile(RoleName.ADMIN);
  const factor = new TOTP({ secret: new Secret({ size: 20 }) });
  vi.stubEnv('PI_ADMIN_TOTP', JSON.stringify({ [admin.id]: factor.secret.base32 }));
  await enrollLocalCredential(admin.id, admin.supabaseId, password);
  const credentials = { email: admin.email, password };
  const challenge = await post('/login').send(credentials).expect(403);
  expect(challenge.body.error.code).toBe('MFA_REQUIRED');
  expect(challenge.headers['set-cookie']).toBeUndefined();
  const otp = factor.generate();
  const result = await post('/login').send({ ...credentials, otp }).expect(204);
  await post('/login').send({ ...credentials, otp }).expect(401);
  const cookie = result.headers['set-cookie'][0].split(';')[0];
  await api.get(root + '/me').set('Cookie', cookie).expect(200);
  vi.stubEnv('PI_ADMIN_TOTP', '{}');
  await api.get(root + '/me').set('Cookie', cookie).expect(401);
});

it('recovers encrypted pending mail and drops superseded codes', async () => {
  const user = await profile();
  const token = await issue(user.email, 'activation');
  const send = mockResend();
  vi.stubEnv('PI_MAIL_KEY', 'ab'.repeat(32));
  await prisma.$transaction(tx => enqueuePassword(tx, token, digest(token)));
  const [row] = await prisma.$queryRaw<Array<{payload: Buffer}>>`SELECT payload FROM pi_auth.mail_queue WHERE token_hash=${digest(token)}`;
  expect(Buffer.from(row!.payload).includes(token)).toBe(false);
  await deliverNext();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]?.[1]?.body).toContain(token);
  await prisma.$transaction(tx => enqueuePassword(tx, token, digest(token)));
  await activate(token).expect(204);
  await deliverNext();
  expect(send).toHaveBeenCalledTimes(1);
});

it('allows only isolated staging configuration and rejects proxy and production mixups', async () => {
  const url = 'postgresql://pi_auth_runtime:temporary@127.0.0.1:55446/property_insiders_s7';
  vi.stubEnv('PI_AUTH_TARGET', 'staging');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', url);
  vi.stubEnv('PI_PROXY_SECRET', 'aa'.repeat(32));
  vi.stubEnv('PI_MAIL_KEY', 'bb'.repeat(32));
  vi.stubEnv('PI_ADMIN_TOTP', JSON.stringify({ test: 'A'.repeat(32) }));
  vi.stubEnv('CORS_ORIGIN', 'https://127.0.0.1:37443');
  vi.stubEnv('PI_AUTH_ORIGIN', 'https://127.0.0.1:37443');
  expect(selfHosted()).toBe(true);
  await api.get(root + '/me').set('X-PI-Caddy-Client-IP','127.0.0.1').expect(403);
  vi.stubEnv('DATABASE_URL', url.replace('property_insiders_s7', 'property_insiders_rehearsal'));
  expect(selfHosted).toThrow();
  vi.stubEnv('PI_AUTH_TARGET', 'production');
  expect(selfHosted).toThrow();
  vi.stubEnv('DATABASE_URL', url.replace('property_insiders_s7', 'property_insiders_production'));
  vi.stubEnv('CORS_ORIGIN', 'https://property-insiders.co.ke');
  vi.stubEnv('PI_AUTH_ORIGIN', 'https://property-insiders.co.ke');
  vi.stubEnv('PI_AUTH_DELIVERY', 'resend');
  vi.stubEnv('RESEND_API_KEY', 're_fixture');
  expect(selfHosted()).toBe(true);
  vi.stubEnv('PI_ADMIN_TOTP', 'invalid-secret-example');
  expect(selfHosted).toThrow();
  vi.stubEnv('PI_ADMIN_TOTP', JSON.stringify({ test: 'A'.repeat(32) }));
  vi.stubEnv('PI_AUTH_ORIGIN', 'https://mail.property-insiders.co.ke');
  vi.stubEnv('CORS_ORIGIN', 'https://mail.property-insiders.co.ke');
  expect(selfHosted).toThrow();
});

it('uses distinct proxy-supplied addresses and rejects forged or forwarded client data', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('PI_PROXY_SECRET', 'aa'.repeat(32));
  function source(ip: string, secret = 'aa'.repeat(32), headers = {}, remoteAddress = '127.0.0.1') {
    return authSource({
      socket: { remoteAddress },
      headers,
      get: (key: string) => key === 'X-PI-Proxy' ? secret : ip,
    } as unknown as Parameters<typeof authSource>[0]);
  }
  expect(source('192.0.2.1')).toBe('192.0.2.1');
  expect(source('2001:db8::1')).toBe('2001:db8::1');
  expect(() => source('invalid')).toThrow();
  expect(() => source('192.0.2.1', 'spoof')).toThrow();
  expect(() => source('192.0.2.1', undefined, { 'x-forwarded-for': '192.0.2.2' })).toThrow();
  expect(() => source('192.0.2.1', undefined, {}, '192.0.2.2')).toThrow();
});

it('requires administrator MFA on a development clone even when the factor file is missing', () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('PI_ADMIN_TOTP', '');
  expect(requiresAdminMfa()).toBe(true);
});
