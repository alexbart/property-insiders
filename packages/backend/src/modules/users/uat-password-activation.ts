import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { ConflictError } from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { hashUatPassword, verifyLocalUat } from '@modules/auth/uat-password';

const bodySchema = z.object({ password: z.string().min(20).max(128) }).strict();

export async function activateUatPassword(req: Request, res: Response): Promise<void> {
  const id = z.string().cuid().parse(req.params['id']);
  const { password } = bodySchema.parse(req.body);
  await verifyLocalUat(prisma);
  const { salt, hash } = await hashUatPassword(password);
  await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id, status: 'PENDING', supabaseId: { startsWith: 'pending-' } },
      data: { status: 'ACTIVE' },
    });
    if (!updated.count) throw new ConflictError('A pending user without an external identity is required');
    await tx.$executeRaw`
      INSERT INTO public.uat_password_credentials (user_id, salt, hash) VALUES (${id}, ${salt}, ${hash})
    `;
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
      action: 'UAT_PASSWORD_ACTIVATED', entity: 'User', entityId: id,
      oldValues: { status: 'PENDING' }, newValues: { status: 'ACTIVE' },
    });
  });
  res.set('Cache-Control', 'no-store').status(204).send();
}