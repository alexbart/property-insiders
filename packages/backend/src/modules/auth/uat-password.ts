import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { AppError, UnauthorizedError } from '@middleware/error-handler';
import { z } from 'zod';
import { approvedUrl, DATABASE, DATASET } from '../../scripts/uat/guard';

const derive = promisify(scrypt);
const tokenPattern = /^uat\.[a-f0-9]{64}$/;
const loginInput = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) }).strict();
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export function uatPasswordMode(): boolean {
  return process.env['NODE_ENV'] === 'development' && process.env['UAT_MODE'] === 'true'
    && process.env['UAT_PASSWORD_AUTH'] === 'true' && !process.env['VERCEL'];
}

export async function verifyLocalUat(client: Pick<Prisma.TransactionClient, '$queryRaw'>): Promise<void> {
  if (!uatPasswordMode()) throw new Error('Local UAT password authentication is disabled');
  approvedUrl(process.env['DATABASE_URL'], process.env['UAT_MODE'], process.env['NODE_ENV']);
  const [target] = await client.$queryRaw<Array<{ name: string; address: string; dataset: string }>>`
    SELECT current_database() AS name, host(inet_server_addr()) AS address, dataset FROM public.uat_dataset
  `;
  if (target?.name !== DATABASE || !['127.0.0.1', '::1'].includes(target.address) || target.dataset !== DATASET) {
    throw new Error('Expected the seeded native local UAT database');
  }
}

function requireLocalRequest(req: Request): void {
  if (!['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
    throw new UnauthorizedError('Local UAT access only');
  }
}

export async function hashUatPassword(password: string, salt = randomBytes(16).toString('hex')): Promise<{ salt: string; hash: string }> {
  const hash = (await derive(password, salt, 64) as Buffer).toString('hex');
  return { salt, hash };
}

let windowStart = 0;
let attempts = 0;
export async function localUatLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!uatPasswordMode()) {
    next();
    return;
  }
  requireLocalRequest(req);
  const now = Date.now();
  if (now - windowStart >= 60_000) {
    windowStart = now;
    attempts = 0;
  }
  if (++attempts > 10) throw new AppError('UAT_LOGIN_RATE_LIMIT', 'Try again in one minute', 429);
  const { email, password } = loginInput.parse(req.body);
  await verifyLocalUat(prisma);
  const [account] = await prisma.$queryRaw<Array<{ id: string; status: string; salt: string; hash: string; revision: number }>>`
    SELECT u.id, u.status, c.salt, c.hash, u.maintenance_identity_revision AS revision
    FROM public.uat_password_credentials c JOIN public.users u ON u.id=c.user_id
    WHERE lower(u.email)=${email.toLowerCase()}
  `;
  const { hash } = await hashUatPassword(password, account?.salt ?? '00000000000000000000000000000000');
  if (!account || !timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(account.hash, 'hex')) || account.status !== 'ACTIVE') {
    throw new UnauthorizedError('Invalid email or password');
  }
  const accessToken = 'uat.' + randomBytes(32).toString('hex');
  const inserted = await prisma.$executeRaw`
    INSERT INTO public.uat_password_sessions (user_id, token_hash, expires_at, identity_revision)
    SELECT id, ${digest(accessToken)}, now() + interval '1 hour', maintenance_identity_revision
      FROM public.users WHERE id=${account.id} AND status='ACTIVE' AND maintenance_identity_revision=${account.revision} FOR UPDATE
    ON CONFLICT (user_id) DO UPDATE SET
      token_hash=excluded.token_hash, expires_at=excluded.expires_at, identity_revision=excluded.identity_revision
  `;
  if (!inserted) throw new UnauthorizedError('Application account is unavailable');
  res.set('Cache-Control', 'no-store').json({ accessToken });
}

export async function localUatUser(req: Request, token: string) {
  requireLocalRequest(req);
  if (!tokenPattern.test(token)) throw new UnauthorizedError('Invalid or expired token');
  await verifyLocalUat(prisma);
  const [user] = await prisma.$queryRaw<Array<{ id: string; email: string; supabaseId: string }>>`
    SELECT u.id, u.email, u.supabase_id AS "supabaseId"
    FROM public.uat_password_sessions s JOIN public.users u ON u.id=s.user_id
    WHERE s.token_hash=${digest(token)} AND s.expires_at>now()
      AND u.status='ACTIVE' AND s.identity_revision=u.maintenance_identity_revision
  `;
  if (!user) throw new UnauthorizedError('Invalid or expired token');
  return user;
}

export async function revokeLocalUatToken(req: Request): Promise<void> {
  if (!uatPasswordMode()) return;
  const token = req.headers.authorization?.slice(7);
  if (token && tokenPattern.test(token)) {
    await prisma.$executeRaw`DELETE FROM public.uat_password_sessions WHERE token_hash=${digest(token)}`;
  }
}