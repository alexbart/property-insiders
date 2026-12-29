import { randomUUID } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { argon, selfHosted } from '@modules/auth/self-hosted';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { authorizationService } from '@security/authorization-service';
import { getAllPermissions, getAllRoles, getPermissionsForRole, RoleName } from '@security/permissions';

const email = 'admin@property-insiders.com';
const ensure = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };

async function main() {
  const mode = process.argv[2];
  ensure(mode === 'seed' || mode === 'verify', 'Choose seed or verify');
  ensure(selfHosted() && process.env['NODE_ENV'] === 'development', 'Local rehearsal only');
  const [target] = await prisma.$queryRaw<Array<{ db: string; addr: string }>>`
    SELECT current_database() AS db,host(inet_server_addr()) AS addr`;
  ensure(target?.db === 'property_insiders_auth_clone' && target.addr === '127.0.0.1', 'Wrong database');
  const profiles = await prisma.user.findMany({
    select: { id: true, email: true, status: true, supabaseId: true,
      userRoles: { select: { role: { select: { name: true, isSystem: true } } } } },
  });
  const roles = getAllRoles();
  const permissions = getAllPermissions();
  const addresses = profiles.map((p) => p.email.trim().toLowerCase());
  ensure(profiles.length === 12 && new Set(addresses).size === 12, 'Unexpected profile count or ambiguous email');
  ensure(profiles.every((p) => p.status === 'ACTIVE' && z.string().uuid().safeParse(p.supabaseId).success &&
    z.string().email().safeParse(p.email).success && p.userRoles.length === 1 &&
    p.userRoles[0]?.role.isSystem && roles.includes(p.userRoles[0].role.name as RoleName)),
  'Profile requires manual reconciliation');
  const admin = profiles[addresses.indexOf(email)];
  if (!admin || admin.userRoles[0]?.role.name !== RoleName.ADMIN) throw new Error('Existing administrator required');
  ensure(new Set(profiles.map((p) => p.userRoles[0]!.role.name)).size === roles.length, 'Incomplete role coverage');
  if (mode === 'seed') {
    ensure(!process.stdin.isTTY, 'Supply a temporary password via protected stdin');
    process.stdin.setEncoding('utf8');
    let password = '';
    for await (const chunk of process.stdin) {
      password += String(chunk);
      ensure(password.length <= 258, 'Password is too long');
    }
    const secret = z.string().min(8).max(256).parse(password.replace(/\r?\n$/, ''));
    const encoded = await hash(secret, argon);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE public.users,public.user_roles,public.roles IN SHARE MODE`;
      const enrolled = await tx.$executeRaw`
        INSERT INTO pi_auth.enrollments(user_id)
        SELECT id FROM public.users WHERE status='ACTIVE' ON CONFLICT DO NOTHING`;
      ensure(enrolled === 12, 'Refusing incomplete or repeated enrollment');
      const seeded = await tx.$executeRaw`
        INSERT INTO pi_auth.credentials(user_id,password_hash,must_rotate)
        SELECT u.id,${encoded},true FROM public.users u
        JOIN public.user_roles ur ON ur.user_id=u.id JOIN public.roles r ON r.id=ur.role_id
        WHERE u.id=${admin.id} AND u.supabase_id=${admin.supabaseId} AND lower(u.email)=${email}
          AND u.status='ACTIVE' AND r.name='ADMIN' AND r.is_system
        ON CONFLICT DO NOTHING`;
      ensure(seeded === 1, 'Refusing to replace an existing password');
      await auditService.logInTransaction(tx, { requestId: randomUUID(), actorType: ActorType.SYSTEM,
        action: 'LOCAL_AUTH_REHEARSAL', entity: 'User', entityId: admin.id, metadata: { enrolled } });
    });
    const [saved] = await prisma.$queryRaw<Array<{ password_hash: string; must_rotate: boolean }>>`
      SELECT password_hash,must_rotate FROM pi_auth.credentials WHERE user_id=${admin.id}`;
    ensure(Boolean(saved?.must_rotate && await verify(saved.password_hash, secret)), 'Credential check failed');
    await authorizationService.seedRolesAndPermissions();
  }
  const [counts] = await prisma.$queryRaw<Array<{ enrolled: number; credentials: number }>>`
    SELECT count(*)::int AS enrolled,count(c.user_id)::int AS credentials
    FROM pi_auth.enrollments e LEFT JOIN pi_auth.credentials c USING(user_id)`;
  ensure(counts?.enrolled === 12, 'Incomplete enrollment');
  const stored = await prisma.role.findMany({ include: { rolePermissions: { include: { permission: true } } } });
  ensure(stored.length === roles.length && await prisma.permission.count() === permissions.length,
    'Unexpected stored role or permission');
  for (const role of roles) {
    const expected = new Set<string>(getPermissionsForRole(role));
    const saved = stored.find((r) => r.name === String(role))?.rolePermissions ?? [];
    ensure(saved.length === expected.size && saved.every((p) => expected.has(p.permission.name)),
      'Stored grants differ for ' + role);
    const members = profiles.filter((p) => p.userRoles[0]!.role.name === String(role));
    for (const member of members) {
      const effective = await authorizationService.getUserPermissions(member.id);
      ensure(effective.roles.length === 1 && effective.roles[0] === role &&
        permissions.every((p) => effective.permissions.includes(p) === expected.has(p)), 'Access mismatch for ' + role);
    }
    console.info(role, members.length, 'profiles', expected.size, 'allowed', permissions.length - expected.size, 'denied');
  }
  console.info(counts, 'Profile/permission checks:', profiles.length * permissions.length);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && error.name === 'Error' ? error.message : 'Rehearsal failed. Check prerequisites.');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
