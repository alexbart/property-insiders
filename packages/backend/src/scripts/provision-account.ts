import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { auditService } from '../modules/audit/audit.service';
import { ActorType } from '../modules/audit/audit.types';
import { authorizationService } from '../security/authorization-service';
import { RoleName } from '../security/permissions';

async function provision(): Promise<void> {
  const args = z.tuple([z.string().uuid(), z.string().email(), z.literal('ADMIN')])
    .safeParse(process.argv.slice(2));
  if (!args.success) throw new Error('Usage: auth:provision <Supabase Auth UUID> <email> ADMIN');
  const [supabaseId, email] = args.data;
  const url = process.env['SUPABASE_URL'];
  if (!url) throw new Error('Set SUPABASE_URL for provisioning.');
  const expectedEmail = email.toLowerCase();
  const authDatabaseUrl = process.env['SUPABASE_AUTH_DATABASE_URL'] ?? process.env['DATABASE_URL'];
  const target = authDatabaseUrl ? new URL(authDatabaseUrl) : null;
  const authProject = new URL(url);
  const projectRef = authProject.hostname.split('.')[0];
  const matchesHostedProject = authProject.protocol === 'https:' && authProject.hostname.endsWith('.supabase.co') &&
    target && (target.hostname === 'db.' + authProject.hostname ||
      (target.hostname.endsWith('.pooler.supabase.com') &&
        decodeURIComponent(target.username).split('.').slice(-1)[0] === projectRef));
  let verifiedEmail: string | undefined;
  if (matchesHostedProject && target) {
    target.searchParams.set('sslmode', 'require');
    const authDb = new PrismaClient({ datasourceUrl: target.toString() });
    try {
      const [identity] = await authDb.$queryRaw<Array<{ email: string }>>`
        SELECT email FROM auth.users
        WHERE id = ${supabaseId}::uuid AND lower(email) = ${expectedEmail} AND email_confirmed_at IS NOT NULL
      `;
      verifiedEmail = identity?.email;
    } finally {
      await authDb.$disconnect();
    }
  } else {
    const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
    if (!key) throw new Error('Set a Supabase secret/service-role key or SUPABASE_AUTH_DATABASE_URL for identity verification.');
    const auth = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await auth.auth.admin.getUserById(supabaseId);
    if (!error && data.user?.email_confirmed_at) verifiedEmail = data.user.email;
  }
  if (!verifiedEmail || verifiedEmail.toLowerCase() !== expectedEmail) {
    throw new Error('The UUID and email must identify an existing, confirmed Supabase Auth user.');
  }

  await authorizationService.seedRolesAndPermissions();
  const requestId = randomUUID();
  const changed = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { supabaseId } });
    if (existing && (existing.status !== 'ACTIVE' || existing.email.toLowerCase() !== email.toLowerCase())) {
      throw new Error('The existing application profile is inactive or has a different email. Review it before retrying.');
    }
    const conflicting = await tx.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, supabaseId: { not: supabaseId } },
      select: { id: true },
    });
    if (conflicting) throw new Error('This email is already linked to a different application identity.');

    const user = existing ?? await tx.user.create({
      data: { email: expectedEmail, supabaseId, status: 'ACTIVE' },
    });
    const role = await tx.role.findUniqueOrThrow({ where: { name: RoleName.ADMIN } });
    const identity = { userId: user.id, roleId: role.id };
    const assigned = await tx.userRole.findUnique({ where: { userId_roleId: identity } });
    if (assigned) return false;
    await tx.userRole.create({ data: identity });
    await auditService.logInTransaction(tx, {
      requestId, actorType: ActorType.SYSTEM, action: 'ADMIN_ACCOUNT_PROVISIONED',
      entity: 'User', entityId: user.id, newValues: { role: RoleName.ADMIN, profileCreated: !existing },
    });
    return true;
  });

  console.info(changed ? 'Administrator profile linked to Supabase Auth.' : 'Administrator role already assigned.');
}

void provision()
  .catch((error: unknown) => {
    console.error(error instanceof Error && error.name === 'Error' ? error.message : 'Provisioning failed. Verify the database target, migrations and identity.');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
