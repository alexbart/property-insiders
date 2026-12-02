import { PrismaClient } from '@prisma/client';
import { approvedUrl, DATABASE, DATASET } from './uat/guard';
import { approvedUatAuthUrl } from './uat/auth-guard';

async function provisionUat(): Promise<void> {
  const dbUrl = approvedUrl(process.env['UAT_DATABASE_URL'], process.env['UAT_MODE'], process.env['NODE_ENV']);
  const authUrl = approvedUatAuthUrl(process.env['UAT_SUPABASE_URL']);
  const key = process.env['UAT_SUPABASE_SERVICE_ROLE_KEY'];
  if (!key) throw new Error('Set UAT_SUPABASE_SERVICE_ROLE_KEY explicitly');

  const verifier = new PrismaClient({ datasourceUrl: dbUrl });
  try {
    const [target] = await verifier.$queryRaw<Array<{ name: string; address: string; dataset: string }>>`
      SELECT current_database() AS name, host(inet_server_addr()) AS address, dataset
      FROM public.uat_dataset
    `;
    if (target?.name !== DATABASE || !['127.0.0.1', '::1'].includes(target.address) || target.dataset !== DATASET) {
      throw new Error('Expected the seeded native local UAT database');
    }
  } finally {
    await verifier.$disconnect();
  }

  process.env['DATABASE_URL'] = dbUrl;
  process.env['SUPABASE_URL'] = authUrl;
  process.env['SUPABASE_SERVICE_ROLE_KEY'] = key;
  // Prevent the shared provisioner from inheriting an Auth database target from a local dotenv file.
  process.env['SUPABASE_AUTH_DATABASE_URL'] = dbUrl;
  await import('./provision-account.js');
}

void provisionUat().catch((error: unknown) => {
  console.error(error instanceof Error && error.name === 'Error' ? error.message : 'UAT provisioning preflight failed');
  process.exitCode = 1;
});