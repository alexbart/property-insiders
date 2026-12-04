import { PrismaClient } from '@prisma/client';

export function runtimeDatabaseUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const url = new URL(value);
  if (!url.hostname.endsWith('.pooler.supabase.com') || url.port !== '6543') return value;

  // Supabase's transaction pooler requires Prisma's PgBouncer mode.
  url.searchParams.set('pgbouncer', 'true');
  if (!url.searchParams.has('sslmode')) url.searchParams.set('sslmode', 'require');
  return url.toString();
}

const datasourceUrl = runtimeDatabaseUrl(process.env['DATABASE_URL']);

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
    log: process.env['NODE_ENV'] === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });

if (process.env['NODE_ENV'] !== 'production') {
  globalForPrisma.prisma = prisma;
}

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}

export async function checkDatabaseConnection(): Promise<void> {
  if (!datasourceUrl) throw new Error('Database connection is not configured');
  await prisma.$queryRaw`SELECT 1`;
}
