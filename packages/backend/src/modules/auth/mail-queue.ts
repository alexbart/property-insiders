import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { logger } from '@middleware/logger';
import { passwordMailer } from './resend';

function mailKey() {
  const key = Buffer.from(process.env['PI_MAIL_KEY'] ?? '', 'hex');
  if (key.length !== 32) throw new Error('Invalid mail encryption configuration');
  return key;
}

export async function enqueuePassword(tx: Prisma.TransactionClient, token: string, hash: string) {
  const id = randomUUID();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', mailKey(), nonce);
  cipher.setAAD(Buffer.from(id + hash));
  const ciphertext = Buffer.concat([cipher.update(token), cipher.final()]);
  const payload = Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  await tx.$executeRaw`INSERT INTO pi_auth.mail_queue(id,token_hash,payload)
    VALUES (${id}::uuid,${hash},${payload})`;
}

type Job = { id: string; token_hash: string; payload: Buffer; attempts: number;
  email: string; purpose: 'activate' | 'reset' };

export async function deliverNext() {
  const send = passwordMailer();
  if (!send) return;
  await prisma.$executeRaw`DELETE FROM pi_auth.mail_queue q WHERE NOT EXISTS
    (SELECT FROM pi_auth.enrollments e WHERE e.token_hash=q.token_hash AND e.expires_at>now())`;
  const [job] = await prisma.$queryRaw<Job[]>`
    WITH pending AS (
      SELECT q.id,e.purpose,u.email FROM pi_auth.mail_queue q
      JOIN pi_auth.enrollments e ON e.token_hash=q.token_hash
      JOIN public.users u ON u.id=e.user_id
      WHERE u.status='ACTIVE' AND e.expires_at>now() AND q.available_at<=now() AND q.attempts<5
      ORDER BY q.available_at LIMIT 1 FOR UPDATE OF q SKIP LOCKED
    )
    UPDATE pi_auth.mail_queue q SET attempts=attempts+1,available_at=now()+interval '45 seconds'
      FROM pending p WHERE p.id=q.id RETURNING q.*,p.email,p.purpose`;
  if (!job) return;
  try {
    const payload = Buffer.from(job.payload);
    const decipher = createDecipheriv('aes-256-gcm', mailKey(), payload.subarray(0,12));
    decipher.setAAD(Buffer.from(job.id + job.token_hash));
    decipher.setAuthTag(payload.subarray(12,28));
    const token = Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString();
    await send(job.email.trim(), job.purpose, token, job.id);
    await prisma.$executeRaw`DELETE FROM pi_auth.mail_queue WHERE id=${job.id}::uuid`;
  } catch {
    logger.error({ jobId: job.id, attempt: job.attempts }, 'Password mail attempt failed');
    if (job.attempts >= 5) {
      await prisma.$executeRaw`UPDATE pi_auth.enrollments SET token_hash=NULL,purpose=NULL,expires_at=NULL
        WHERE token_hash=${job.token_hash}`;
    }
  }
}

export function startPasswordDelivery() {
  if (!passwordMailer()) throw new Error('Email transport required');
  let active = false;
  const timer = setInterval(() => {
    if (active) return;
    active = true;
    void deliverNext().catch(() => logger.error('Password queue unavailable'))
      .finally(() => { active = false; });
  }, 2000);
  timer.unref();
  return timer;
}
