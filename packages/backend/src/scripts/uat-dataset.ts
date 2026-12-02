import { PrismaClient } from '@prisma/client';
import { approvedUrl, requireConfirmation } from './uat/guard';
import { applyDataset } from './uat/dataset';

async function main(): Promise<void> {
  const [action, ...args] = process.argv.slice(2);
  if (action !== 'seed' && action !== 'reset') throw new Error('Expected seed or reset');
  requireConfirmation(action, args);
  const url = approvedUrl(process.env['UAT_DATABASE_URL'], process.env['UAT_MODE'], process.env['NODE_ENV']);
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    console.info(await applyDataset(prisma, action, undefined, process.env['UAT_DOCKER_SERVER_IP']));
  } finally {
    await prisma.$disconnect();
  }
}
void main().catch((error: unknown) => {
  // Prisma errors may contain connection details. Only report guard messages.
  const message = error instanceof Error && error.name === 'Error' ? error.message : 'UAT operation failed and was rolled back';
  console.error(message);
  process.exitCode = 1;
});