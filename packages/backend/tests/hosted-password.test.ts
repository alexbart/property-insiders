import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';

const provider = vi.hoisted(() => ({ getUserById: vi.fn(), updateUserById: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { admin: provider } }) }));
vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: id };
    next();
  },
}));

it('changes only a verified linked active user password and audits the actor without credentials', async () => {
  await authorizationService.seedRolesAndPermissions();
  const account = async (roleName: string, status: 'ACTIVE' | 'PENDING' = 'ACTIVE') => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
    const id = randomUUID();
    return prisma.user.create({
      data: { email: id + '@example.test', supabaseId: id, status, userRoles: { create: { roleId: role.id } } },
    });
  };
  const [admin, tenant, pending] = await Promise.all([account('ADMIN'), account('TENANT'), account('TENANT', 'PENDING')]);
  const password = 'Test-fixture-' + randomUUID();
  const id = randomUUID();
  const api = request(createApp());
  const post = (userId: string) => api.post('/v1/api/users/' + userId + '/password');
  const verified = { id: tenant.supabaseId, email: tenant.email, email_confirmed_at: '2026-12-01T00:00:00Z' };
  provider.getUserById.mockReset().mockResolvedValue({ data: { user: verified }, error: null });
  provider.updateUserById.mockReset().mockResolvedValue({ data: { user: verified }, error: null });

  vi.stubEnv('SUPABASE_URL', 'https://password-test.example.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fixture-only');
  try {
    await post(tenant.id).send({ password }).expect(401);
    await post(tenant.id).set('x-test-user', tenant.id).send({ password }).expect(403);
    await post(pending.id).set('x-test-user', admin.id).send({ password }).expect(409);
    await post(tenant.id).set('x-test-user', admin.id).send({ password: 'short' }).expect(400);
    provider.getUserById.mockResolvedValueOnce({ data: { user: { ...verified, email: 'other@example.test' } }, error: null });
    await post(tenant.id).set('x-test-user', admin.id).send({ password }).expect(409);
    expect(provider.updateUserById).not.toHaveBeenCalled();

    await post(tenant.id).set('x-test-user', admin.id).set('x-request-id', id).send({ password })
      .expect(204).expect('Cache-Control', 'no-store');
    expect(provider.updateUserById).toHaveBeenCalledTimes(1);
    expect(provider.updateUserById).toHaveBeenCalledWith(tenant.supabaseId, { password });
    const audit = await prisma.auditLog.findMany({ where: { requestId: id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map(({ action, userId, entityId }) => ({ action, userId, entityId }))).toEqual([
      { action: 'HOSTED_PASSWORD_CHANGE_REQUESTED', userId: admin.id, entityId: tenant.id },
      { action: 'HOSTED_PASSWORD_CHANGED', userId: admin.id, entityId: tenant.id },
    ]);
    expect(JSON.stringify(audit)).not.toContain(password);
    expect(await prisma.user.findUnique({ where: { id: tenant.id }, select: { status: true } })).toEqual({ status: 'ACTIVE' });

    provider.updateUserById.mockResolvedValueOnce({ data: { user: null }, error: { status: 422, message: 'Provider policy' } });
    const failed = await post(tenant.id).set('x-test-user', admin.id).send({ password }).expect(400);
    expect(failed.text).not.toContain(password);
  } finally {
    vi.unstubAllEnvs();
  }
});
