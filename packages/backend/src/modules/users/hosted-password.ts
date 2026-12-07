import type { Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { AppError, ConflictError, NotFoundError } from '@middleware/error-handler';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';

const passwordInput = z.object({ password: z.string().min(8).max(128) }).strict();
const authIdentity = z.string().uuid();

function unavailable(): AppError {
  return new AppError('PASSWORD_CHANGE_UNAVAILABLE', 'Hosted password changes are unavailable', 503);
}

export async function changeHostedPassword(req: Request, res: Response): Promise<void> {
  const { password } = passwordInput.parse(req.body);
  const user = await prisma.user.findUnique({
    where: { id: req.params['id'] ?? '' },
    select: { id: true, status: true, supabaseId: true, email: true },
  });
  if (!user) throw new NotFoundError('User');
  if (user.status !== 'ACTIVE' || !authIdentity.safeParse(user.supabaseId).success) {
    throw new ConflictError('An active account linked to a confirmed sign-in identity is required');
  }

  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url || !key) throw unavailable();
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const identity = await client.auth.admin.getUserById(user.supabaseId);
  if (identity.error && identity.error.status !== 404) throw unavailable();
  if (!identity.data.user?.email_confirmed_at || identity.data.user.id !== user.supabaseId ||
      identity.data.user.email?.toLowerCase() !== user.email.toLowerCase()) {
    throw new ConflictError('An active account linked to a confirmed matching sign-in identity is required');
  }

  const event = {
    requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
    entity: 'User', entityId: user.id,
  };
  await auditService.log({ ...event, action: 'HOSTED_PASSWORD_CHANGE_REQUESTED' });
  const update = await client.auth.admin.updateUserById(user.supabaseId, { password });
  if (update.error) {
    await auditService.log({ ...event, action: 'HOSTED_PASSWORD_CHANGE_FAILED' });
    if (update.error.status === 400 || update.error.status === 422) {
      throw new AppError('PASSWORD_REJECTED', 'The sign-in provider rejected this password. Choose a different password.', 400);
    }
    throw unavailable();
  }
  await auditService.log({ ...event, action: 'HOSTED_PASSWORD_CHANGED' });
  res.set('Cache-Control', 'no-store').status(204).end();
}
