import { isIP } from 'node:net';
import { TOTP } from 'otpauth';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { AppError, ForbiddenError, UnauthorizedError } from '@middleware/error-handler';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';

const cookie = '__Host-pi_session';
const options = { httpOnly: true, secure: true, sameSite: 'strict' as const, path: '/' };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const input = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(256),
  otp: z.string().regex(/^[0-9]{6}$/).optional(),
  newPassword: z.string().min(8).max(256).optional(),
}).strict();
// The pinned binding defaults to Argon2id. The DB constraint also enforces it.
const argon = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
let dummy: Promise<string> | undefined;
type Profile = { id: string; email: string; supabaseId: string };

// Self-hosting is opt-in. Never silently
// downgrade an invalid selection to the hosted or UAT password provider.
export function selfHosted(): boolean {
  const provider = process.env['PI_AUTH_PROVIDER'];
  if (!provider || provider === 'supabase') {
    if (process.env['PI_AUTH_TARGET']) throw new Error('Explicit local provider required');
    return false;
  }
  const env = process.env['NODE_ENV'];
  const db = process.env['DATABASE_URL'];
  const origin = process.env['PI_AUTH_ORIGIN'];
  const unavailable = new AppError('LOCAL_AUTH_DISABLED', 'Local authentication unavailable', 503);
  if (provider !== 'local' || !db || !origin || !['test', 'development', 'production'].includes(env ?? '') ||
      process.env['VERCEL'] || process.env['UAT_MODE'] === 'true' ||
      process.env['UAT_PASSWORD_AUTH'] === 'true') throw unavailable;
  const url = new URL(db);
  if (env === 'production') {
    const target = process.env['PI_AUTH_TARGET'];
    const rehearsal = target === 'staging';
    const hostname = new URL(origin);
    if ((!rehearsal && target !== 'production') ||
        hostname.origin !== origin || hostname.protocol !== 'https:' ||
        (rehearsal ? origin !== 'https://127.0.0.1:37443' :
          origin !== 'https://property-insiders.co.ke') ||
        process.env['CORS_ORIGIN'] !== origin || url.protocol !== 'postgresql:' ||
        url.hostname !== '127.0.0.1' || url.username !== 'pi_auth_runtime' || !url.password ||
        url.pathname !== (rehearsal ? '/property_insiders_s7' : '/property_insiders_production') ||
        url.search || url.hash || !/^[a-f0-9]{64}$/.test(process.env['PI_PROXY_SECRET'] ?? '') ||
        !/^[a-f0-9]{64}$/.test(process.env['PI_MAIL_KEY'] ?? '') ||
        process.env['PI_MAIL_KEY'] === process.env['PI_PROXY_SECRET'] ||
        !process.env['PI_ADMIN_TOTP'] ||
        (rehearsal ? process.env['PI_AUTH_DELIVERY'] !== 'outbox' :
          process.env['PI_AUTH_DELIVERY'] !== 'resend' || !process.env['RESEND_API_KEY']?.startsWith('re_') ||
          Boolean(process.env['PI_AUTH_TEST_RECIPIENT']))) throw unavailable;
    adminFactors();
    return true;
  }
  if (process.env['PI_AUTH_TARGET']) throw unavailable;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgresql:', 'postgres:'].includes(url.protocol) ||
      (url.pathname !== '/property_insiders_auth_clone' &&
       !(env === 'test' && url.pathname === '/property_insiders_ci')) ||
      [...url.searchParams].some(([k, v]) => k !== 'schema' || v !== 'public') ||
      new URL(origin).origin !== origin || !origin.startsWith('https://') ||
      (env === 'development' && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname))) throw unavailable;
  return true;
}

function adminFactors() {
  let config: unknown;
  try { config = JSON.parse(process.env['PI_ADMIN_TOTP'] ?? '{}'); }
  catch { throw new UnauthorizedError(); }
  const factors = z.record(z.string().min(1), z.string().regex(/^[A-Z2-7]{32}$/))
    .parse(config);
  if (!Object.keys(factors).length || new Set(Object.values(factors)).size !== Object.keys(factors).length) {
    throw new UnauthorizedError();
  }
  return factors;
}

export function authSource(req: Request): string {
  if (process.env['NODE_ENV'] !== 'production') return req.ip ?? 'local';
  if (req.headers['x-forwarded-for'] || req.headers['forwarded']) throw new ForbiddenError();
  const address = req.get('X-PI-Caddy-Client-IP');
  if (req.socket.remoteAddress !== '127.0.0.1' || !address || !isIP(address) ||
      !process.env['PI_PROXY_SECRET'] || req.get('X-PI-Proxy') !== process.env['PI_PROXY_SECRET']) {
    throw new ForbiddenError();
  }
  return address;
}

function requireLoopback(req: Request) {
  authSource(req);
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') ||
      req.headers['x-forwarded-for'] || req.headers['forwarded']) throw new ForbiddenError();
}

export function hasLocalCookie(req: Request): boolean {
  return (req.headers.cookie ?? '').split(';').some((s) => s.trim().startsWith(cookie + '='));
}

function checkOrigin(req: Request) {
  requireLoopback(req);
  if (req.get('Origin') !== process.env['PI_AUTH_ORIGIN']) throw new ForbiddenError('Invalid origin');
}

function sessionDigest(req: Request) {
  const tokens = (req.headers.cookie ?? '').split(';').map((s) => s.trim())
    .filter((s) => s.startsWith(cookie + '='));
  const token = tokens[0]?.slice(cookie.length + 1) ?? '';
  if (tokens.length !== 1 || !/^[a-f0-9]{64}$/.test(token) || req.headers.authorization)
    throw new UnauthorizedError();
  return digest(token);
}

// Internal only. No public enrollment route or automatic email-based linking.
export async function enrollLocalCredential(userId: string, subject: string, password: string) {
  if (!selfHosted()) throw new ForbiddenError();
  z.string().uuid().parse(subject);
  const encoded = await hash(z.string().min(8).max(256).parse(password), argon);
  await prisma.$transaction(async (tx) => {
    const added = await tx.$executeRaw`
      INSERT INTO pi_auth.credentials(user_id,password_hash)
      SELECT id,${encoded} FROM public.users
      WHERE id=${userId} AND supabase_id=${subject} AND status='ACTIVE' FOR UPDATE
      ON CONFLICT DO NOTHING`;
    if (!added) throw new ForbiddenError('Account unavailable or already enrolled');
    await auditService.logInTransaction(tx, {
      requestId: randomUUID(), actorType: ActorType.SYSTEM,
      action: 'LOCAL_CREDENTIAL_ENROLLED', entity: 'User', entityId: userId,
    });
  });
}

export async function reserveAttempt(bucket: string, limit: number) {
  const [row] = await prisma.$queryRaw<Array<{ attempts: number }>>`
    INSERT INTO pi_auth.login_limits AS l (bucket, attempts, expires_at)
    VALUES (${bucket}, 1, now() + interval '1 minute')
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN l.expires_at <= now() THEN 1 ELSE l.attempts + 1 END,
      expires_at = CASE WHEN l.expires_at <= now() THEN now() + interval '1 minute' ELSE l.expires_at END
    RETURNING attempts`;
  if (!row || row.attempts > limit) throw new AppError('LOGIN_LIMIT', 'Try again later', 429);
}

export async function localLogin(req: Request, res: Response) {
  checkOrigin(req);
  if (!req.is('application/json') || req.headers.authorization) throw new ForbiddenError();
  const { email, password, newPassword, otp } = input.parse(req.body);
  await reserveAttempt(digest('source:' + authSource(req)), 30);
  await reserveAttempt(digest('account:' + email.toLowerCase()), 6);
  const rows = await prisma.$queryRaw<Array<Profile & { encoded: string | null; status: string; rotate: boolean }>>`
    SELECT u.id,u.email,u.supabase_id AS "supabaseId",u.status,c.password_hash AS encoded,c.must_rotate AS rotate
    FROM public.users u LEFT JOIN pi_auth.credentials c ON u.id=c.user_id
    WHERE lower(trim(u.email))=lower(${email}) LIMIT 2`;
  const account = rows.length === 1 ? rows[0] : undefined;
  dummy ??= hash(randomBytes(32), argon);
  const valid = await verify(account?.encoded ?? await dummy, password);
  if (!valid || !account?.encoded || account.status !== 'ACTIVE') {
    await auditService.log({ requestId: req.id, actorType: ActorType.ANONYMOUS,
      action: 'LOGIN_FAILED', entity: 'User' });
    throw new UnauthorizedError('Invalid email or password');
  }
  if (account.rotate && (!newPassword || newPassword === password)) {
    throw new AppError('PASSWORD_CHANGE_REQUIRED', 'Choose a different password before signing in', 403);
  }
  if (!account.rotate && newPassword) throw new ForbiddenError('Initial password already changed');
  const requireMfa = process.env['NODE_ENV'] === 'production' || process.env['NODE_ENV'] === 'test' && !!process.env['PI_ADMIN_TOTP'];
  const admin = requireMfa && await prisma.userRole.findFirst({
    where: { userId: account.id, role: { name: 'ADMIN' } }, select: { id: true },
  });
  let counter: number | undefined;
  if (admin) {
    const secret = adminFactors()[account.id];
    if (!secret) throw new ForbiddenError('Administrator enrollment required');
    if (!otp) throw new AppError('MFA_REQUIRED', 'Enter your authenticator code', 403);
    const factor = new TOTP({ secret });
    const timestamp = Date.now();
    const delta = factor.validate({ token: otp, timestamp, window: 1 });
    if (delta === null) throw new UnauthorizedError('Invalid authenticator code');
    counter = factor.counter({ timestamp }) + delta;
  }
  const replacement = newPassword ? await hash(newPassword, argon) : null;
  const token = randomBytes(32).toString('hex');
  await prisma.$transaction(async (tx) => {
    if (counter !== undefined) {
      const claimed = await tx.$executeRaw`INSERT INTO pi_auth.mfa_counters AS m(user_id,last_counter)
        VALUES (${account.id},${counter}) ON CONFLICT(user_id) DO UPDATE SET last_counter=EXCLUDED.last_counter
        WHERE m.last_counter < EXCLUDED.last_counter`;
      if (!claimed) throw new UnauthorizedError('Authenticator code already used');
    }
    if (replacement) {
      const changed = await tx.$executeRaw`
        UPDATE pi_auth.credentials SET password_hash=${replacement}, must_rotate=false
        WHERE user_id=${account.id} AND must_rotate AND password_hash=${account.encoded}`;
      if (!changed) throw new UnauthorizedError();
      await auditService.logInTransaction(tx, { requestId: req.id, actorType: ActorType.USER,
        userId: account.id, action: 'INITIAL_PASSWORD_CHANGED', entity: 'User', entityId: account.id });
    }
    const inserted = await tx.$executeRaw`
      INSERT INTO pi_auth.sessions(token_hash,user_id,expires_at,mfa_verified)
      SELECT ${digest(token)},u.id,now()+interval '1 hour',${counter !== undefined}
      FROM public.users u JOIN pi_auth.credentials c ON c.user_id=u.id
      WHERE u.id=${account.id} AND u.status='ACTIVE' AND u.email=${account.email}
        AND u.supabase_id=${account.supabaseId} AND c.password_hash=${replacement ?? account.encoded} AND NOT c.must_rotate
      FOR UPDATE OF u,c`;
    if (!inserted) throw new UnauthorizedError();
    await tx.user.update({ where: { id: account.id }, data: { lastLoginAt: new Date() } });
    await auditService.logInTransaction(tx, { requestId: req.id, actorType: ActorType.USER,
      userId: account.id, action: 'LOGIN', entity: 'User', entityId: account.id });
    await tx.$executeRaw`DELETE FROM pi_auth.sessions WHERE expires_at <= now()`;
    await tx.$executeRaw`DELETE FROM pi_auth.login_limits WHERE expires_at <= now()`;
  });
  res.set('Cache-Control', 'no-store').cookie(cookie, token, { ...options, maxAge: 3600000 }).status(204).end();
}

export { argon, checkOrigin, digest };

export async function localUser(req: Request) {
  requireLoopback(req);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) checkOrigin(req);
  const [user] = await prisma.$queryRaw<Array<Profile & { admin: boolean; verified: boolean }>>`
    SELECT u.id,u.email,u.supabase_id AS "supabaseId",s.mfa_verified AS verified,
      EXISTS(SELECT FROM public.user_roles ur JOIN public.roles r ON r.id=ur.role_id
        WHERE ur.user_id=u.id AND r.name='ADMIN') AS admin
    FROM pi_auth.sessions s JOIN public.users u ON u.id=s.user_id
    WHERE s.token_hash=${sessionDigest(req)} AND s.expires_at > now() AND u.status='ACTIVE'`;
  if (!user) throw new UnauthorizedError();
  if (process.env['NODE_ENV'] === 'production' || (process.env['NODE_ENV'] === 'test' && process.env['PI_ADMIN_TOTP'])) {
    if (user.admin && (!user.verified || !adminFactors()[user.id])) throw new UnauthorizedError();
  }
  return { id: user.id, email: user.email, supabaseId: user.supabaseId };
}

export async function localLogout(req: Request, res: Response) {
  const id = req.user!.id;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`DELETE FROM pi_auth.sessions WHERE token_hash=${sessionDigest(req)}`;
    await auditService.logInTransaction(tx, { requestId: req.id, actorType: ActorType.USER,
      userId: id, action: 'LOGOUT', entity: 'User', entityId: id });
  });
  res.set('Cache-Control', 'no-store').clearCookie(cookie, options).status(204).end();
}
