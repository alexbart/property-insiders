import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { authorizationService } from '../src/security/authorization-service';
import { approvedUatAuthUrl } from '../src/scripts/uat/auth-guard';

const provider = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser: provider.getUser } }),
}));

afterEach(() => vi.unstubAllEnvs());

it('accepts the hosted UAT Supabase project and rejects invalid Auth URLs', () => {
  expect(approvedUatAuthUrl('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321');
  expect(approvedUatAuthUrl('https://syntheticuat.supabase.co')).toBe('https://syntheticuat.supabase.co');
  expect(approvedUatAuthUrl('https://zewpacxxgskuwcmrhmfh.supabase.co')).toBe('https://zewpacxxgskuwcmrhmfh.supabase.co');
  for (const value of [undefined, 'http://example.com', 'https://syntheticuat.supabase.co/auth/v1']) {
    expect(() => approvedUatAuthUrl(value)).toThrow();
  }
});

it('checks admin access, commits user creation and role updates, and denies inactive and unlinked identities', async () => {
  vi.stubEnv('SUPABASE_URL', 'https://syntheticuat.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-key');
  await authorizationService.seedRolesAndPermissions();
  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
  const adminIdentity = randomUUID();
  const staffIdentity = randomUUID();
  const admin = await prisma.user.create({
    data: {
      email: adminIdentity + '@example.test', supabaseId: adminIdentity, status: 'ACTIVE',
      userRoles: { create: { roleId: adminRole.id } },
    },
  });
  const accepted = new Set([adminIdentity, staffIdentity, 'unlinked']);
  provider.getUser.mockImplementation(async (token: string) => accepted.has(token)
    ? { data: { user: { id: token, email: token + '@example.test' } }, error: null }
    : { data: { user: null }, error: { status: 401, code: 'bad_jwt' } });
  const api = request(createApp());
  const base = '/v1/api';
  const bearer = (value: string) => 'Bearer ' + value;

  await api.get(base + '/auth/me').expect(401);
  await api.get(base + '/auth/me').set('Authorization', bearer('foreign-project-token')).expect(401);
  await api.get(base + '/auth/me').set('Authorization', bearer('unlinked')).expect(401);
  const profile = await api.get(base + '/auth/me').set('Authorization', bearer(adminIdentity)).expect(200);
  expect(profile.body.roles).toContain('ADMIN');
  const created = await api.post(base + '/users').set('Authorization', bearer(adminIdentity))
    .send({ email: staffIdentity + '@example.test', roles: ['TENANT'] }).expect(201);
  expect(created.body).toMatchObject({ status: 'PENDING', roles: ['TENANT'] });
  const saved = await prisma.user.findUniqueOrThrow({ where: { email: staffIdentity + '@example.test' } });
  expect(created.body.id).toBe(saved.id);
  expect(await prisma.auditLog.count({ where: { entityId: saved.id, action: 'USER_PROVISIONED', userId: admin.id } })).toBe(1);

  // Link only the disposable integration fixture to its accepted provider identity.
  await prisma.user.update({ where: { id: saved.id }, data: { supabaseId: staffIdentity } });
  await api.get(base + '/auth/me').set('Authorization', bearer(staffIdentity)).expect(401);
  const userPath = base + '/users/' + saved.id;
  await api.patch(userPath + '/status').set('Authorization', bearer(adminIdentity)).send({ status: 'ACTIVE' }).expect(200);
  await api.get(base + '/auth/me').set('Authorization', bearer(staffIdentity)).expect(200);
  await api.post(base + '/users').set('Authorization', bearer(staffIdentity)).send({ email: 'denied@example.test' }).expect(403);
  const assigned = await api.put(userPath + '/roles').set('Authorization', bearer(adminIdentity))
    .send({ roles: ['PROPERTY_MANAGER'] }).expect(200);
  expect(assigned.body.roles).toEqual(['PROPERTY_MANAGER']);
  await api.patch(userPath + '/status').set('Authorization', bearer(adminIdentity)).send({ status: 'INACTIVE' }).expect(200);
  await api.get(base + '/auth/me').set('Authorization', bearer(staffIdentity)).expect(401);
});