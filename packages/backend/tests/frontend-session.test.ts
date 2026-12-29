import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { enrollLocalCredential, selfHosted } from '../src/modules/auth/self-hosted';
import { authorizationService } from '../src/security/authorization-service';
import { getAllRoles } from '../src/security/permissions';

it.runIf(process.env['PI_SESSION_TEST'] === '1')('serves the local role fixtures for the React suite', async () => {
  const origin = 'https://127.0.0.1:3445';
  vi.stubEnv('PI_AUTH_PROVIDER', 'local');
  vi.stubEnv('PI_AUTH_ORIGIN', origin);
  expect(selfHosted()).toBe(true);
  const [db] = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  expect(db?.name).toBe('property_insiders_ci');
  await authorizationService.seedRolesAndPermissions();
  const app = createApp();
  const server = createServer({
    cert: readFileSync(process.env['PI_TEST_CERT']!),
    key: readFileSync(process.env['PI_TEST_KEY']!),
  }, (req, res) => {
    // jsdom omits the browser Origin header on same-origin XHR POST.
    if (req.method === 'POST' && !req.headers.origin) req.headers.origin = origin;
    app(req, res);
  });
  const ids: string[] = [];
  try {
    for (const role of getAllRoles()) {
      const profile = await prisma.user.create({ data: {
        email: role + '@example.test', supabaseId: randomUUID(), status: 'ACTIVE',
        userRoles: { create: { role: { connect: { name: role } } } },
      } });
      ids.push(profile.id);
      await enrollLocalCredential(profile.id, profile.supabaseId, 'synthetic fixture password');
    }
    await new Promise<void>((ready, reject) => {
      server.once('error', reject);
      server.listen(3445, '127.0.0.1', ready);
    });
    const result = await promisify(execFile)(process.execPath, [
      resolve('../../node_modules/vitest/vitest.mjs'), 'run', 'tests/local-session.test.tsx', '--reporter=verbose',
    ], { cwd: resolve('../frontend'), env: { ...process.env, NODE_EXTRA_CA_CERTS: process.env['PI_TEST_CERT'] } });
    console.log(result.stdout);
  } finally {
    server.close();
    vi.unstubAllEnvs();
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
}, 160000);
