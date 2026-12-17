import type { Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { AppError, ConflictError, NotFoundError } from '@middleware/error-handler';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';

const input = z.object({ authUid: z.string().uuid() }).strict();
const hostedUatOrigin = 'https://zewpacxxgskuwcmrhmfh.supabase.co';
const vpsRehearsalOrigin = 'https://staging.property-insiders.co.ke';

export async function linkHostedUatIdentity(req: Request, res: Response): Promise<void> {
  const url = process.env['SUPABASE_URL']?.replace(/\/$/, '');
  const hostedUat = process.env['VITE_HOSTED_UAT'] === 'true' && url === hostedUatOrigin;
  const vpsRehearsal = process.env['VPS_REHEARSAL_UID_LINK'] === 'true' && !process.env['VERCEL'] &&
    process.env['CORS_ORIGIN']?.replace(/\/$/, '') === vpsRehearsalOrigin;
  if (!hostedUat && !vpsRehearsal) throw new NotFoundError('Route');

  const id = z.string().cuid().parse(req.params['id']);
  const authUid = input.parse(req.body).authUid.toLowerCase();
  const profile = await prisma.user.findUnique({
    where: { id },
    select: { email: true, status: true, supabaseId: true },
  });
  if (!profile) throw new NotFoundError('User');
  if (profile.status !== 'PENDING' || !profile.supabaseId.startsWith('pending-')) {
    throw new ConflictError('A pending user without an external identity is required');
  }

  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  const unavailable = new AppError('UAT_ACTIVATION_UNAVAILABLE', 'Supabase identity verification is unavailable', 503);
  if (!url || !key) throw unavailable;
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const identity = await client.auth.admin.getUserById(authUid);
  if (identity.error && identity.error.status !== 404) throw unavailable;
  const user = identity.data.user;
  if (!user?.email_confirmed_at || user.id !== authUid || user.email?.toLowerCase() !== profile.email.toLowerCase()) {
    throw new ConflictError('The UID must identify a confirmed Supabase user with the same email');
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(900101)::text AS lock`;
    const linked = await tx.user.findUnique({ where: { supabaseId: authUid }, select: { id: true } });
    if (linked) throw new ConflictError('This Supabase identity is already linked');
    const updated = await tx.user.updateMany({
      where: { id, email: profile.email, supabaseId: profile.supabaseId, status: 'PENDING' },
      data: { supabaseId: authUid, status: 'ACTIVE' },
    });
    if (updated.count !== 1) throw new ConflictError('The pending profile changed. Reload and try again.');
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
      action: 'USER_ACTIVATED', entity: 'User', entityId: id,
      oldValues: { status: 'PENDING' }, newValues: { status: 'ACTIVE' },
      metadata: { method: vpsRehearsal ? 'VPS rehearsal identity link' : 'hosted UAT identity link' },
    });
  });

  res.set('Cache-Control', 'no-store').status(204).end();
}
