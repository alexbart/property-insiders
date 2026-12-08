import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { auditService } from '../modules/audit/audit.service';
import { ActorType } from '../modules/audit/audit.types';
import { authorizationService } from '../security/authorization-service';
import { getPermissionsForRole, RoleName } from '../security/permissions';

const legacyRoles = [RoleName.AGENT, RoleName.FINANCE_OFFICER];
const target = RoleName.OPERATIONS_OFFICER;
const mappingSchema = z.array(z.object({
  userId: z.string().cuid(),
  from: z.array(z.enum([RoleName.AGENT, RoleName.FINANCE_OFFICER])).min(1).max(2),
  to: z.literal(target),
}).strict()).min(1).max(100);

async function run(): Promise<void> {
  const [mappingFile, confirmation, extra] = process.argv.slice(2);
  if (extra || (confirmation && !/^--apply=[a-f0-9]{64}$/.test(confirmation))) {
    throw new Error('Usage: migrate-operations-officers [mapping.json [--apply=<preview hash>]]');
  }
  const url = new URL(process.env['DATABASE_URL'] ?? '');
  if (process.env['NODE_ENV'] !== 'development' || process.env['VERCEL'] ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/property_insiders_uat' ||
      [...url.searchParams].some(([key, value]) => key !== 'schema' || value !== 'public')) {
    throw new Error('Role migration tooling is limited to the dedicated local UAT database');
  }
  const input = mappingFile ? mappingSchema.parse(JSON.parse(await readFile(mappingFile, 'utf8'))) : undefined;
  if (input && new Set(input.map((item) => item.userId)).size !== input.length) throw new Error('Duplicate user in migration mapping');
  const result = await prisma.$transaction(async (tx) => {
    const [database] = await tx.$queryRaw<Array<{ name: string; host: string | null }>>`
      SELECT current_database() AS name, host(inet_server_addr()) AS host
    `;
    if (database?.name !== 'property_insiders_uat' || !['127.0.0.1', '::1'].includes(database.host ?? '')) {
      throw new Error('Could not verify local UAT database');
    }
    if (confirmation) {
      await tx.$executeRaw`LOCK TABLE public.users, public.user_roles IN SHARE ROW EXCLUSIVE MODE`;
    }
    if (confirmation && input) {
      const previous = await tx.auditLog.findMany({
        where: { action: 'OPERATIONS_OFFICER_ROLE_MIGRATED', metadata: { path: ['previewHash'], equals: confirmation.slice(8) } },
        select: { entityId: true, oldValues: true, newValues: true },
      });
      if (previous.length === input.length) {
        const snapshot = z.object({ assignments: z.array(z.object({ role: z.object({ name: z.string() }) })) });
        const replacement = z.object({ assignmentId: z.string() });
        const current = await tx.userRole.findMany({ where: { userId: { in: input.map(({ userId }) => userId) } }, include: { role: true } });
        if (current.length === input.length && input.every((entry) => {
          const history = previous.find(({ entityId }) => entityId === entry.userId);
          const before = snapshot.safeParse(history?.oldValues);
          const after = replacement.safeParse(history?.newValues);
          return before.success && after.success &&
            JSON.stringify(before.data.assignments.map(({ role }) => role.name).sort()) === JSON.stringify([...entry.from].sort()) &&
            current.some((assignment) => assignment.userId === entry.userId &&
              assignment.id === after.data.assignmentId && assignment.role.name === String(target) && assignment.role.isSystem);
        })) return { mode: 'already applied', hash: confirmation.slice(8) };
      }
    }
    const candidates = await tx.user.findMany({
      where: { userRoles: { some: { role: { name: { in: legacyRoles } } } } },
      select: {
        id: true, status: true, userRoles: {
          select: { id: true, assignedAt: true, assignedBy: true, roleId: true, role: { select: { name: true, isSystem: true } } },
          orderBy: { role: { name: 'asc' } },
        },
      },
      orderBy: { id: 'asc' },
    });
    const report: Array<{
      userId: string;
      status: string;
      assignedRoles: string[];
      currentPermissions: string[];
      eligible: boolean;
      proposedPermissions: string[] | null;
    }> = [];
    for (const user of candidates) {
      const current = await authorizationService.getUserPermissionsInTransaction(tx, user.id);
      const eligible = user.userRoles.every(({ role }) => role.isSystem && legacyRoles.includes(role.name as RoleName));
      report.push({
        userId: user.id, status: user.status, assignedRoles: user.userRoles.map(({ role }) => role.name),
        currentPermissions: current.permissions.sort(), eligible,
        proposedPermissions: eligible ? [...getPermissionsForRole(target)].sort() : null,
      });
    }
    if (!input) {
      return { mode: 'report', report };
    }
    const plan = [...input].sort((a, b) => a.userId.localeCompare(b.userId)).map((entry) => {
      const candidate = candidates.find(({ id }) => id === entry.userId);
      const review = report.find(({ userId }) => userId === entry.userId);
      if (!candidate || !review?.eligible ||
          JSON.stringify(review.assignedRoles) !== JSON.stringify([...entry.from].sort())) {
        throw new Error('Mapping no longer matches eligible legacy-only assignments: ' + entry.userId);
      }
      return { ...review, legacyAssignments: candidate.userRoles };
    });
    const hash = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
    if (!confirmation) {
      return { mode: 'dry-run', target, hash, plan };
    }
    if (confirmation !== '--apply=' + hash) throw new Error('Preview hash no longer matches');
    const role = await tx.role.findUnique({ where: { name: target } });
    if (!role?.isSystem) throw new Error('Seed the system role catalogue before applying');
    const requestId = randomUUID();
    for (const entry of plan) {
      await tx.userRole.deleteMany({ where: { userId: entry.userId, id: { in: entry.legacyAssignments.map(({ id }) => id) } } });
      const replacement = await tx.userRole.create({ data: { userId: entry.userId, roleId: role.id } });
      await auditService.logInTransaction(tx, {
        requestId, actorType: ActorType.SYSTEM, action: 'OPERATIONS_OFFICER_ROLE_MIGRATED',
        entity: 'User', entityId: entry.userId,
        oldValues: { assignments: entry.legacyAssignments }, newValues: { role: target, assignmentId: replacement.id },
        metadata: { previewHash: hash },
      });
    }
    return { mode: 'applied', requestId, affected: plan.length, hash };
  }, { timeout: 60_000 });
  console.log(JSON.stringify(result, null, 2));
}

void run().catch((error: unknown) => {
  console.error(error instanceof Error && error.name === 'Error' ? error.message : 'Role migration failed');
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
