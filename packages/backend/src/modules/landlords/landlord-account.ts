import type { Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { AppError, ConflictError, NotFoundError } from '@middleware/error-handler';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { selfHosted } from '../auth/self-hosted';

const inputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('PROVISION'), authUserId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('REVOKE') }).strict(),
  z.object({ action: z.literal('RESTORE') }).strict(),
]);

async function verifiedEmail(id: string): Promise<string> {
  if (selfHosted()) throw new NotFoundError('Hosted provisioning');
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url || !key) {
    throw new AppError('AUTH_PROVISIONING_UNAVAILABLE', 'Account verification is unavailable', 503);
  }
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.admin.getUserById(id);
  if (error && error.status !== 404) {
    throw new AppError('AUTH_PROVISIONING_UNAVAILABLE', 'Account verification is unavailable', 503);
  }
  if (!data.user?.email_confirmed_at || !data.user.email) {
    throw new ConflictError('A confirmed Supabase Auth account is required');
  }
  return data.user.email.toLowerCase();
}

export async function changeLandlordAccount(req: Request, res: Response): Promise<void> {
  const input = inputSchema.parse(req.body);
  const landlordId = req.params['id'] ?? '';
  const email = input.action === 'PROVISION' ? await verifiedEmail(input.authUserId) : undefined;

  const result = await prisma.$transaction(async (tx) => {
    // Use the same disclosure lock order as grant mutations and report delivery.
    await tx.$queryRaw`SELECT revision FROM landlord_disclosure_revision WHERE id = 1 FOR UPDATE`;
    const landlord = await tx.landlord.findUnique({
      where: { id: landlordId },
      include: { user: { include: { userRoles: { include: { role: true } } } } },
    });
    if (!landlord) throw new NotFoundError('Landlord');

    if (input.action === 'PROVISION') {
      if (landlord.status !== 'ACTIVE' || landlord.userId || email !== landlord.email?.toLowerCase() || !email) {
        throw new ConflictError('An active, unlinked landlord with a matching email is required');
      }
      const existing = await tx.user.findFirst({
        where: { OR: [{ supabaseId: input.authUserId }, { email: { equals: email, mode: 'insensitive' } }] },
      });
      if (existing) throw new ConflictError('The identity already belongs to an application account');

      const role = await tx.role.findUniqueOrThrow({ where: { name: 'LANDLORD' } });
      const user = await tx.user.create({
        data: { email, supabaseId: input.authUserId, status: 'ACTIVE', userRoles: { create: { roleId: role.id } } },
      });
      await tx.landlord.update({ where: { id: landlordId }, data: { userId: user.id } });
    } else {
      const user = landlord.user;
      if (!user || user.userRoles.length !== 1 || user.userRoles[0]?.role.name !== 'LANDLORD' || !z.string().uuid().safeParse(user.supabaseId).success) {
        throw new ConflictError('A dedicated landlord sign-in account is required');
      }
      if (input.action === 'RESTORE' && (landlord.status !== 'ACTIVE' || user.status !== 'INACTIVE')) {
        throw new ConflictError('An active landlord with revoked sign-in is required');
      }
      if (input.action === 'REVOKE' && user.status === 'INACTIVE') return { status: 'INACTIVE' };
      await tx.user.update({
        where: { id: user.id }, data: { status: input.action === 'REVOKE' ? 'INACTIVE' : 'ACTIVE' },
      });
      if (input.action === 'REVOKE') {
        // Changing the link advances the existing financial identity revision.
        await tx.landlord.update({ where: { id: landlordId }, data: { userId: null } });
        await tx.landlord.update({ where: { id: landlordId }, data: { userId: user.id } });
      }
    }
    const status = input.action === 'REVOKE' ? 'INACTIVE' : 'ACTIVE';
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
      action: `LANDLORD_SIGN_IN_${input.action}`, entity: 'Landlord', entityId: landlordId,
      newValues: { status },
    });
    return { status };
  });
  res.json(result);
}
