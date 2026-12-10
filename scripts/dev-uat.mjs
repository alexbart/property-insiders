import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const backend = new URL('../packages/backend/', import.meta.url);
const frontend = new URL('../packages/frontend/', import.meta.url);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const children = new Set();
let stopping = false;

async function settings(directory) {
  try {
    return parseEnv(await readFile(new URL('.env.uat.local', directory), 'utf8'));
  } catch {
    throw new Error('Loadable .env.uat.local required in ' + fileURLToPath(directory));
  }
}

function parseUrl(value, label) {
  try {
    const url = new URL(value);
    if (loopback.has(url.hostname)) return url;
  } catch {
    // Keep connection credentials out of diagnostics.
  }
  throw new Error(label + ' must be a valid loopback URL');
}

function port(value, label) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(label + ' must be a valid TCP port');
  }
  return String(Number(value));
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}

function launch(label, directory, args, env) {
  const child = spawn(process.execPath, args, { cwd: fileURLToPath(directory), env, stdio: 'inherit' });
  children.add(child);
  child.once('error', () => {
    console.error(label + ' could not start.');
    stop(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    if (!stopping) {
      console.error(label + ' exited.');
      stop(code || 1);
    }
  });
}

async function main() {
  const [api, web] = await Promise.all([settings(backend), settings(frontend)]);
  if (api.NODE_ENV !== 'development' || api.UAT_MODE !== 'true' || api.UAT_PASSWORD_AUTH !== 'true'
    || web.VITE_UAT_PASSWORD_AUTH !== 'true' || process.env.VERCEL) {
    throw new Error('Enable local development UAT password mode in both UAT files.');
  }
  const db = parseUrl(api.DATABASE_URL, 'DATABASE_URL');
  const uat = parseUrl(api.UAT_DATABASE_URL, 'UAT_DATABASE_URL');
  if (db.href !== uat.href || !['postgres:', 'postgresql:'].includes(db.protocol)
    || db.pathname !== '/property_insiders_uat' || db.hash
    || [...db.searchParams].some(([key, value]) => key !== 'schema' || value !== 'public')) {
    throw new Error('Both database settings must identify the same dedicated local UAT database.');
  }

  const apiPort = port(api.PORT ?? '3001', 'Backend port');
  const apiUrl = parseUrl(web.VITE_API_URL, 'VITE_API_URL');
  const origin = parseUrl(api.CORS_ORIGIN, 'CORS_ORIGIN');
  const webPort = port(origin.port || '80', 'Frontend port');
  if (apiUrl.protocol !== 'http:' || apiUrl.port !== apiPort || apiUrl.username || apiUrl.password
    || origin.protocol !== 'http:' || origin.href !== origin.origin + '/' || webPort === apiPort) {
    throw new Error('Configure matching HTTP loopback URLs and distinct backend and frontend ports.');
  }

  const requireBackend = createRequire(new URL('package.json', backend));
  const requireFrontend = createRequire(new URL('package.json', frontend));
  const { PrismaClient } = requireBackend('@prisma/client');
  const prisma = new PrismaClient({ datasourceUrl: db.href });
  try {
    const [target] = await prisma.$queryRaw`
      SELECT current_database() AS name, host(inet_server_addr()) AS address, dataset
      FROM public.uat_dataset
    `;
    if (target?.name !== 'property_insiders_uat' || !['127.0.0.1', '::1'].includes(target.address)
      || target.dataset !== 'kenya-portfolio-v1') throw new Error('Unexpected dataset');
  } catch {
    throw new Error('Could not verify the seeded local UAT database. No apps started.');
  } finally {
    await prisma.$disconnect();
  }

  if (stopping) return;
  const browserHost = '127.0.0.1';
  const frontendOrigin = 'http://' + browserHost + ':' + webPort;
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(?:DATABASE_URL|SUPABASE_|VITE_|UAT_|CORS_ORIGIN|PORT|API_PREFIX|CLOUDINARY_URL)/i.test(name)) delete env[name];
  }
  launch('Backend', backend, ['--import', 'tsx', 'src/server.ts'], {
    ...env, NODE_ENV: 'development', UAT_MODE: 'true', UAT_PASSWORD_AUTH: 'true',
    DATABASE_URL: db.href, CORS_ORIGIN: frontendOrigin, API_PREFIX: '/v1/api',
    PORT: apiPort, LOG_LEVEL: api.LOG_LEVEL || 'info',
    CLOUDINARY_URL: api.CLOUDINARY_URL || '',
    DOTENV_CONFIG_PATH: process.platform === 'win32' ? 'NUL' : '/dev/null',
    FORMER_OWNER_DISCLOSURE_RELEASE_ENABLED: 'false', LANDLORD_FINANCIAL_REPORTING_ENABLED: 'false',
    PENALTY_POSTING_ENABLED: 'false', RENT_BILLING_SCHEDULER_ENABLED: 'false',
  });
  const vite = join(dirname(requireFrontend.resolve('vite/package.json')), 'bin', 'vite.js');
  launch('Frontend', frontend, [vite, '--mode', 'uat', '--host', browserHost, '--port', webPort, '--strictPort'], {
    ...env, NODE_ENV: 'development', VITE_API_URL: 'http://127.0.0.1:' + apiPort,
    VITE_UAT_PASSWORD_AUTH: 'true', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_APP_NAME: web.VITE_APP_NAME || 'Property Insiders',
    VITE_APP_VERSION: web.VITE_APP_VERSION || '0.0.1',
  });
}

process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
main().catch((error) => {
  console.error(error.message);
  stop(1);
});