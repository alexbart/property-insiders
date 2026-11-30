import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { logger } from '../src/middleware/logger';
import { prisma, runtimeDatabaseUrl } from '../src/lib/prisma';

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth }) }));

it('uses the same protected routes and OpenAPI contract under /v1/api and /api', async () => {
  const app = createApp();
  await request(app).get('/v1/api/health').expect(200);
  await request(app).get('/api/health').expect(200);
  const missingToken = await request(app).get('/v1/api/auth/me').expect(401);
  expect(missingToken.body.error.message).toBe('Missing or invalid authorization header');
  const spec = await request(app).get('/v1/api/openapi.json').expect(200);
  expect(spec.body.servers).toEqual(expect.arrayContaining([{ url: '/v1/api', description: 'Current API origin' }]));
  await request(app).get('/v2/api/health').expect(404);
});

it('authenticates a linked identity and rejects an unprovisioned account', async () => {
  process.env['SUPABASE_URL'] = 'https://example.supabase.co';
  process.env['SUPABASE_ANON_KEY'] = 'test-key';
  const supabaseId = randomUUID();
  const email = supabaseId + '@example.test';
  const profile = await prisma.user.create({ data: { email, supabaseId, status: 'ACTIVE' } });
  auth.signInWithPassword.mockResolvedValue({ data: { user: { id: supabaseId }, session: {
    access_token: 'fixture-access', refresh_token: 'fixture-refresh',
  } }, error: null });
  auth.getUser.mockResolvedValue({ data: { user: { id: supabaseId, email } }, error: null });
  const app = createApp();
  const session = await request(app).post('/v1/api/auth/login')
    .send({ email, password: 'fixture-password' }).expect(200);
  expect(session.body.user.id).toBe(profile.id);
  expect(session.body.tokens.accessToken).toBe('fixture-access');
  const me = await request(app).get('/v1/api/auth/me')
    .set('Authorization', 'Bearer fixture-access').expect(200);
  expect(me.body.id).toBe(profile.id);

  auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
  const rejectedToken = await request(app).get('/v1/api/auth/me')
    .set('Authorization', 'Bearer expired-fixture').expect(401);
  expect(rejectedToken.body.error.message).toBe('Invalid or expired token');

  auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 503 } });
  const unavailable = await request(app).get('/v1/api/auth/me')
    .set('Authorization', 'Bearer fixture-access').expect(503);
  expect(unavailable.body.error.code).toBe('AUTH_PROVIDER_UNAVAILABLE');

  auth.signInWithPassword.mockResolvedValueOnce({ data: { user: { id: randomUUID() }, session: {} }, error: null });
  await request(app).post('/v1/api/auth/login').send({ email, password: 'fixture-password' }).expect(401);
});

it('configures Prisma for the Supabase transaction pooler only', () => {
  const target = 'postgresql://postgres.fixture@example.pooler.supabase.com:6543/postgres?schema=public';
  const url = new URL(runtimeDatabaseUrl(target)!);
  expect(url.searchParams.get('pgbouncer')).toBe('true');
  expect(url.searchParams.get('sslmode')).toBe('require');
  expect(url.searchParams.get('schema')).toBe('public');
  const session = target.replace(':6543', ':5432');
  const local = 'postgresql://localhost:55433/property_insiders';
  expect(runtimeDatabaseUrl(session)).toBe(session);
  expect(runtimeDatabaseUrl(local)).toBe(local);
});

it('records a safe database code when readiness fails', async () => {
  const query = vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce({ code: 'P2010', meta: { code: '42P05' }, message: 'sensitive fixture' });
  const log = vi.spyOn(logger, 'error');
  try {
    const response = await request(createApp()).get('/v1/api/health/ready').expect(503);
    expect(log).toHaveBeenCalledWith({
      requestId: response.headers['x-request-id'],
      stage: 'database_connection',
      databaseCode: '42P05',
    }, 'Readiness check failed');
    expect(response.text).not.toContain('sensitive fixture');
  } finally {
    query.mockRestore();
    log.mockRestore();
  }
});

it('normalizes the configured CORS origin and only allows that origin', async () => {
  const origin = 'https://frontend.example.test';
  const previous = env.CORS_ORIGIN;
  env.CORS_ORIGIN = origin + '/';
  try {
    const app = createApp();
    const preflight = (requestOrigin: string) => request(app)
      .options('/v1/api/auth/me')
      .set('Origin', requestOrigin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization');

    const allowed = await preflight(origin).expect(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(origin);
    const denied = await preflight('https://untrusted.example.test').expect(204);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  } finally {
    env.CORS_ORIGIN = previous;
  }
});
