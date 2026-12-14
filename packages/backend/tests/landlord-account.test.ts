import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const provider = vi.hoisted(() => ({ getUser: vi.fn(), getUserById: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser: provider.getUser, admin: { getUserById: provider.getUserById } } }),
}));

async function account(roleName: string) {
  const id = randomUUID();
  const role = await prisma.role.upsert({ where: { name: roleName }, create: { name: roleName }, update: {} });
  return prisma.user.create({
    data: { supabaseId: id, email: id + '@example.test', status: 'ACTIVE', userRoles: { create: { roleId: role.id } } },
  });
}

it('requires an admin and a verified matching identity, then revokes and restores application sign-in', async () => {
  vi.stubEnv('SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-server-key');
  try {
    await prisma.role.upsert({ where: { name: 'LANDLORD' }, create: { name: 'LANDLORD' }, update: {} });
    const admin = await account('ADMIN');
    const manager = await account('PROPERTY_MANAGER');
    const authUserId = randomUUID();
    const email = authUserId + '@example.test';
    const landlord = await prisma.landlord.create({ data: { name: 'Test landlord', type: 'INDIVIDUAL', email } });
    provider.getUser.mockImplementation(async (token: string) => ({ data: { user: { id: token, email } }, error: null }));
    const api = request(createApp());
    const change = (token: string, body: Record<string, string>) =>
      api.post('/v1/api/landlords/' + landlord.id + '/sign-in').set('Authorization', 'Bearer ' + token).send(body);
    const me = () => api.get('/v1/api/auth/me').set('Authorization', 'Bearer ' + authUserId);
    const provision = { action: 'PROVISION', authUserId };

    expect((await change(manager.supabaseId, provision)).status).toBe(403);
    expect(provider.getUserById).not.toHaveBeenCalled();
    provider.getUserById.mockResolvedValue({ data: { user: { email: 'other@example.test', email_confirmed_at: 'confirmed' } }, error: null });
    expect((await change(admin.supabaseId, provision)).status).toBe(409);
    provider.getUserById.mockResolvedValue({ data: { user: { email, email_confirmed_at: 'confirmed' } }, error: null });
    expect((await change(admin.supabaseId, provision)).status).toBe(200);
    expect((await change(admin.supabaseId, provision)).status).toBe(409);
    expect((await me()).status).toBe(200);

    expect((await change(admin.supabaseId, { action: 'REVOKE' })).status).toBe(200);
    expect((await me()).status).toBe(401);
    expect((await change(admin.supabaseId, { action: 'RESTORE' })).status).toBe(200);
    expect((await me()).status).toBe(200);
    const updated = await prisma.landlord.findUniqueOrThrow({ where: { id: landlord.id } });
    expect(updated.financialIdentityRevision).toBeGreaterThan(1);
    expect(await prisma.landlordFinancialGrant.count({ where: { landlordId: landlord.id } })).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each([undefined, '', '   '])('creates an unlinked landlord and its audit for account input %j', async (userId) => {
  vi.stubEnv('SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon');
  try {
    const admin = await account('ADMIN');
    const tag = randomUUID();
    const email = tag + '@example.test';
    const { authorizationService } = await import('../src/security/authorization-service');
    await authorizationService.seedRolesAndPermissions();
    provider.getUser.mockResolvedValue({ data: { user: { id: admin.supabaseId, email: admin.email } }, error: null });
    const response = await request(createApp())
      .post('/v1/api/landlords')
      .set('Authorization', 'Bearer ' + admin.supabaseId)
      .send({ type: 'INDIVIDUAL', name: 'Creation regression', email, identification: tag, userId })
      .expect(201);
    expect(response.body).toMatchObject({ email, createdBy: admin.id, status: 'ACTIVE' });

    const saved = await prisma.landlord.findUniqueOrThrow({ where: { email } });
    expect(response.body.id).toBe(saved.id);
    expect(response.body.userId).toBeNull();
    expect(saved.userId).toBeNull();
    expect(await prisma.auditLog.count({
      where: { entityId: saved.id, action: 'LANDLORD_CREATED', userId: admin.id },
    })).toBe(1);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('saves blank optional identifiers as null and rejects duplicate registration numbers', async () => {
  vi.stubEnv('SUPABASE_URL', 'https://example.test');
  vi.stubEnv('SUPABASE_ANON_KEY', 'test-anon');
  try {
    const admin = await account('ADMIN');
    provider.getUser.mockResolvedValue({ data: { user: { id: admin.supabaseId, email: admin.email } }, error: null });
    const api = request(createApp());
    const create = (body: { type: 'INDIVIDUAL' | 'CORPORATE'; identification?: string; registrationNo?: string; email?: string }) =>
      api.post('/v1/api/landlords')
        .set('Authorization', 'Bearer ' + admin.supabaseId)
        .send({ name: 'Registration number regression', ...body });

    for (const blank of [undefined, '', '', '   ']) {
      const identification = randomUUID();
      const response = await create({
        type: 'INDIVIDUAL',
        identification,
        ...(blank === undefined ? {} : { email: blank, registrationNo: blank }),
      }).expect(201);
      expect(response.body).toMatchObject({ email: null, registrationNo: null });
      const saved = await prisma.landlord.findUniqueOrThrow({ where: { identification } });
      expect(saved).toMatchObject({ email: null, registrationNo: null });
    }

    const registrationNo = randomUUID();
    for (const registration of [randomUUID(), registrationNo]) {
      const response = await create({
        type: 'CORPORATE',
        registrationNo: registration,
        email: '',
        identification: '',
      }).expect(201);
      expect(response.body).toMatchObject({ email: null, identification: null });
    }
    const duplicate = await create({ type: 'CORPORATE', registrationNo }).expect(409);
    expect(duplicate.body.error).toMatchObject({
      code: 'CONFLICT',
      message: 'Landlord with this registration number already exists',
    });
    expect(await prisma.landlord.count({ where: { registrationNo } })).toBe(1);
  } finally {
    vi.unstubAllEnvs();
  }
});
