import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { authorizationService } from '../security/authorization-service';
import { auditService } from '../modules/audit/audit.service';
import { ActorType } from '../modules/audit/audit.types';
import { hashUatPassword, verifyLocalUat } from '../modules/auth/uat-password';

const email = 'admin@property-insiders.com';

async function seed(): Promise<void> {
  const password = process.env['UAT_ADMIN_PASSWORD'];
  if (!password || password.length < 20 || password.length > 128) throw new Error('Set a fresh UAT administrator password of at least 20 characters');
  await verifyLocalUat(prisma);
  await authorizationService.seedRolesAndPermissions();
  const { salt, hash } = await hashUatPassword(password);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(804001)`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS public.uat_password_credentials (
        user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
        salt text NOT NULL, hash text NOT NULL
      )
    `;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS public.uat_password_sessions (
        user_id text PRIMARY KEY REFERENCES public.uat_password_credentials(user_id) ON DELETE CASCADE,
        token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL, identity_revision integer NOT NULL
      )
    `;
    await tx.$executeRaw`
      CREATE OR REPLACE FUNCTION public.revoke_uat_session_on_status_change()
      RETURNS trigger LANGUAGE plpgsql AS $body$
      BEGIN
        IF NEW.status IS DISTINCT FROM OLD.status THEN
          DELETE FROM public.uat_password_sessions WHERE user_id=NEW.id;
        END IF;
        RETURN NEW;
      END;
      $body$
    `;
    await tx.$executeRaw`DROP TRIGGER IF EXISTS revoke_uat_session_on_status_change ON public.users`;
    await tx.$executeRaw`
      CREATE TRIGGER revoke_uat_session_on_status_change
      AFTER UPDATE OF status ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.revoke_uat_session_on_status_change()
    `;
    const existing = await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
    if (existing) throw new Error('The UAT administrator already exists. No credentials were changed');
    const role = await tx.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
    const user = await tx.user.create({
      data: { email, supabaseId: 'uat-password-' + randomUUID(), status: 'ACTIVE', userRoles: { create: { roleId: role.id } } },
    });
    await tx.$executeRaw`
      INSERT INTO public.uat_password_credentials (user_id, salt, hash) VALUES (${user.id}, ${salt}, ${hash})
    `;
    await auditService.logInTransaction(tx, {
      requestId: randomUUID(), actorType: ActorType.SYSTEM, action: 'UAT_ADMIN_PASSWORD_PROVISIONED',
      entity: 'User', entityId: user.id, newValues: { role: 'ADMIN' },
    });
  });
  console.info('Local UAT administrator provisioned.');
}

void seed().catch((error: unknown) => {
  console.error(error instanceof Error && error.name === 'Error' ? error.message : 'UAT administrator provisioning failed');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());