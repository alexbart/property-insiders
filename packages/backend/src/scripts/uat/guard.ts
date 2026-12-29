import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';

export const DATASET = 'kenya-portfolio-v1';
export const DATABASE = 'property_insiders_uat';

export function approvedUrl(raw: string | undefined, mode: string | undefined, nodeEnv: string | undefined): string {
  if (mode !== 'true' || nodeEnv === 'production' || !raw) throw new Error('An explicit non-production UAT target is required');
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    throw new Error('Invalid UAT database URL');
  }
  if (
    !['postgresql:', 'postgres:'].includes(target.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    || target.pathname !== '/' + DATABASE
    || [...target.searchParams].some(([key, value]) => key !== 'schema' || value !== 'public')
    || target.hash
  ) throw new Error('UAT requires the dedicated local database and public schema');
  return target.toString();
}

export function requireConfirmation(action: 'seed' | 'reset', args: string[]): void {
  if (args.length !== 1 || args[0] !== action + ':' + DATASET) throw new Error('Provide the exact dataset confirmation');
}

const infrastructure = [
  '_prisma_migrations', 'roles', 'permissions', 'role_permissions',
  'landlord_disclosure_revision', 'former_owner_disclosure_policies', 'tenant_reference_counters',
];

export function approvedServerAddresses(bridgeAddress?: string): string[] {
  if (bridgeAddress === undefined) return ['127.0.0.1', '::1'];
  const [first, second] = bridgeAddress.split('.').map(Number);
  const isPrivate = first === 10 || (first === 172 && second !== undefined && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
  if (isIP(bridgeAddress) !== 4 || !isPrivate) {
    throw new Error('Expected an exact private IPv4 address for the UAT Docker bridge');
  }
  return [bridgeAddress];
}

export async function lockTarget(tx: Prisma.TransactionClient, database: string, addresses: string[]): Promise<string[]> {
  const [identity] = await tx.$queryRaw<Array<{ name: string; address: string }>>`
    SELECT current_database() AS name, host(inet_server_addr()) AS address
  `;
  if (identity?.name !== database || !addresses.includes(identity.address)) {
    throw new Error('Connected database identity failed UAT verification');
  }
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(804001)`;
  const schemas = await tx.$queryRaw<Array<{ schema: string }>>`
    SELECT nspname AS schema FROM pg_namespace
    WHERE nspname NOT IN ('public', 'information_schema') AND nspname !~ '^pg_'
  `;
  if (schemas.some(({ schema }) => schema !== 'pi_auth')) {
    throw new Error('UAT database contains another schema');
  }
  // The auth schema is not part of the demo dataset. Never reset a database
  // with live credentials, sessions, counters or unexpected auth relations.
  if (schemas.length) {
    const auth = await tx.$queryRaw<Array<{ name: string }>>`
      SELECT relname AS name FROM pg_class
      WHERE relnamespace='pi_auth'::regnamespace AND relkind NOT IN ('i','I')
      ORDER BY relname COLLATE "C"`;
    if (auth.map(({ name }) => name).join(',') !== 'credentials,enrollments,login_limits,mail_queue,mfa_counters,sessions') {
      throw new Error('Unexpected authentication inventory');
    }
    await tx.$executeRaw`LOCK TABLE pi_auth.credentials, pi_auth.sessions, pi_auth.login_limits, pi_auth.enrollments, pi_auth.mail_queue, pi_auth.mfa_counters IN ACCESS EXCLUSIVE MODE`;
    const [state] = await tx.$queryRaw<Array<{ occupied: boolean }>>`
      SELECT EXISTS(SELECT FROM pi_auth.credentials) OR EXISTS(SELECT FROM pi_auth.sessions)
        OR EXISTS(SELECT FROM pi_auth.login_limits) OR EXISTS(SELECT FROM pi_auth.enrollments)
        OR EXISTS(SELECT FROM pi_auth.mail_queue) OR EXISTS(SELECT FROM pi_auth.mfa_counters) AS occupied`;
    if (!state || state.occupied) throw new Error('Refusing to modify authentication data');
  }
  const rows = await tx.$queryRaw<Array<{ name: string }>>`
    SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
  `;
  const names = rows.map(({ name }) => name);
  if (!['_prisma_migrations', 'properties', 'leases', 'vendors', 'AuditLog'].every((name) => names.includes(name))) {
    throw new Error('Apply the application migrations before using the UAT dataset');
  }
  const tables = names.filter((name) => !infrastructure.includes(name) && name !== 'uat_dataset');
  await tx.$executeRaw(Prisma.sql`LOCK TABLE ${tableList(tables)} IN ACCESS EXCLUSIVE MODE`);
  return tables;
}

function table(name: string): Prisma.Sql {
  return Prisma.raw(qualifiedName(name));
}

function qualifiedName(name: string): string {
  return 'public."' + name.replaceAll('"', '""') + '"';
}

function tableList(names: string[]): Prisma.Sql {
  // Names come from the live public-schema catalogue and are escaped as identifiers.
  return Prisma.raw(names.map(qualifiedName).join(', '));
}

export async function fingerprint(tx: Prisma.TransactionClient, tables: string[]): Promise<{ hash: string; count: number }> {
  const sha = createHash('sha256');
  let count = 0;
  for (const name of tables) {
    const [result] = await tx.$queryRaw<Array<{ count: number; digest: string }>>(Prisma.sql`
      SELECT count(*)::int AS count,
        coalesce(md5(string_agg(md5(row_to_json(t)::text), '' ORDER BY md5(row_to_json(t)::text))), '') AS digest
      FROM ${table(name)} t
    `);
    if (!result) throw new Error('Could not verify the dataset inventory');
    count += result.count;
    sha.update(JSON.stringify([name, result.count, result.digest]));
  }
  return { hash: sha.digest('hex'), count };
}

export async function clearDataset(tx: Prisma.TransactionClient, tables: string[]): Promise<void> {
  // RESTRICT makes dependencies outside the verified inventory a hard stop.
  // lockTarget already locked and verified both FK dependents are empty.
  const [auth] = await tx.$queryRaw<Array<{ present: boolean }>>`
    SELECT to_regnamespace('pi_auth') IS NOT NULL AS present`;
  const dependencies = auth?.present ? Prisma.sql`, pi_auth.credentials, pi_auth.sessions, pi_auth.enrollments, pi_auth.mfa_counters` : Prisma.empty;
  await tx.$executeRaw(Prisma.sql`TRUNCATE ${tableList(tables)}${dependencies} RESTRICT`);
}
