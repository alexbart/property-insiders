import { enqueuePassword } from './mail-queue';
import { logger } from '@middleware/logger';
import { passwordMailer } from './resend';
import { randomBytes, randomUUID } from 'node:crypto';
import { lstat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { hash, verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { ForbiddenError, NotFoundError, ValidationError } from '@middleware/error-handler';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { argon, authSource, checkOrigin, digest, reserveAttempt, selfHosted } from './self-hosted';

type Purpose = 'activate' | 'reset';
const recipient = z.object({ email: z.string().trim().email().max(254) }).strict();
const finish = z.object({
  token: z.string().regex(/^[0-9a-f]{64}$/),
  password: z.string().min(8).max(256),
}).strict();
const invalid = () => new ValidationError('Invalid or expired password request');

function guard(req: Request, res: Response) {
  if (!selfHosted()) throw new NotFoundError('Route');
  checkOrigin(req);
  if (!req.is('application/json')) throw new ForbiddenError();
  res.set('Cache-Control', 'no-store');
}

export async function requestPassword(req: Request, res: Response, purpose: Purpose) {
  guard(req, res);
  const send = passwordMailer();
  const outbox = process.env['PI_AUTH_OUTBOX'] ?? '';
  if (!send) {
    if (!isAbsolute(outbox)) throw new NotFoundError('Password delivery');
    const dir = await lstat(outbox);
    if (!dir.isDirectory() || (process.platform !== 'win32' && (dir.mode & 0o077))) {
      throw new ForbiddenError('Private outbox required');
    }
  }
  const { email } = recipient.parse(req.body);
  await reserveAttempt(digest('delivery-source:' + authSource(req)), 20);
  await reserveAttempt(digest('delivery:' + email.toLowerCase()), 3);
  const token = randomBytes(32).toString('hex');
  const destination = await prisma.$transaction(async (tx) => {
    const profiles = await tx.$queryRaw<Array<{ id: string; email: string; status: string }>>`
      SELECT id,email,status FROM public.users WHERE lower(trim(email))=lower(${email})
      ORDER BY id LIMIT 2 FOR UPDATE`;
    const profile = profiles[0];
    if (profiles.length !== 1 || !profile || profile.status !== 'ACTIVE') return;
    const address = recipient.parse({ email: profile.email }).email;
    const allowed = process.env['PI_AUTH_TEST_RECIPIENT']?.trim();
    if (send && allowed && address.toLowerCase() !== allowed.toLowerCase()) return;
    const changed = await tx.$executeRaw`
      UPDATE pi_auth.enrollments SET token_hash=${digest(token)},purpose=${purpose},
        expires_at=now()+interval '15 minutes'
      WHERE user_id=${profile.id} AND EXISTS (
        SELECT 1 FROM pi_auth.credentials WHERE user_id=${profile.id}
      ) = ${purpose === 'reset'}`;
    if (!changed) return;
    await auditService.logInTransaction(tx, { requestId: req.id, actorType: ActorType.ANONYMOUS,
      action: purpose === 'activate' ? 'ACTIVATION_REQUESTED' : 'PASSWORD_RESET_REQUESTED',
      entity: 'User', entityId: profile.id });
    if (send && process.env['NODE_ENV'] === 'production') {
      await enqueuePassword(tx, token, digest(token));
      return;
    }
    if (send) return address;
    await writeFile(join(outbox, randomUUID() + '.json'),
      JSON.stringify({ email: profile.email, purpose, token }), { mode: 0o600, flag: 'wx' });
    return undefined;
  });
  // Do not expose enrollment or provider latency through the public response.
  res.status(202).json({ message: 'If eligible, instructions will be delivered.', delivery: send ? 'email' : 'outbox' });
  if (send && destination) {
    try {
      await send(destination, purpose, token);
    } catch {
      logger.error({ requestId: req.id, purpose }, 'Password email delivery failed');
      // A newer request may already have replaced this challenge.
      await prisma.$executeRaw`UPDATE pi_auth.enrollments SET token_hash=NULL,purpose=NULL,expires_at=NULL
        WHERE token_hash=${digest(token)}`.catch(() => {
        logger.error({ requestId: req.id }, 'Could not invalidate undelivered challenge');
      });
    }
  }
}

export async function completePassword(req: Request, res: Response, purpose: Purpose) {
  guard(req, res);
  const { token, password } = finish.parse(req.body);
  await reserveAttempt(digest('redeem-source:' + authSource(req)), 30);
  const key = digest(token);
  const [link] = await prisma.$queryRaw<Array<{ user_id: string; previous: string | null }>>`
    SELECT e.user_id,c.password_hash AS previous FROM pi_auth.enrollments e
    LEFT JOIN pi_auth.credentials c USING(user_id)
    WHERE e.token_hash=${key} AND e.purpose=${purpose} AND e.expires_at>now()`;
  if (!link || (purpose === 'reset') !== Boolean(link.previous)) throw invalid();
  if (link.previous && await verify(link.previous, password)) throw new ValidationError('Choose a different password');
  const encoded = await hash(password, argon);
  await prisma.$transaction(async (tx) => {
    const [active] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM public.users WHERE id=${link.user_id} AND status='ACTIVE' FOR UPDATE`;
    if (!active) throw invalid();
    const consumed = await tx.$executeRaw`
      UPDATE pi_auth.enrollments SET token_hash=NULL,purpose=NULL,expires_at=NULL
      WHERE user_id=${active.id} AND token_hash=${key} AND purpose=${purpose}
        AND expires_at>clock_timestamp()`;
    if (consumed !== 1) throw invalid();
    const changed = purpose === 'activate'
      ? await tx.$executeRaw`INSERT INTO pi_auth.credentials(user_id,password_hash)
          VALUES(${active.id},${encoded}) ON CONFLICT DO NOTHING`
      : await tx.$executeRaw`UPDATE pi_auth.credentials SET password_hash=${encoded},must_rotate=false
          WHERE user_id=${active.id} AND password_hash=${link.previous}`;
    if (!changed) throw invalid();
    await auditService.logInTransaction(tx, { requestId: req.id, actorType: ActorType.USER,
      userId: active.id, entity: 'User', entityId: active.id,
      action: purpose === 'activate' ? 'PASSWORD_ACTIVATED' : 'PASSWORD_RESET' });
  });
  res.status(204).end();
}
