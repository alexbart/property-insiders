import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: id };
    next();
  },
}));
afterEach(() => vi.unstubAllEnvs());

it('enforces scope and one active meter, preserves correction history, and previews measured usage only', async () => {
  await authorizationService.seedRolesAndPermissions();
  async function account(role: string) {
    const token = randomUUID();
    const assignment = await prisma.role.findUniqueOrThrow({ where: { name: role } });
    return prisma.user.create({ data: { email: token + '@example.test', supabaseId: token, status: 'ACTIVE', userRoles: { create: { roleId: assignment.id } } } });
  }
  const [admin, otherAdmin, officer, stranger] = await Promise.all([
    account('ADMIN'), account('ADMIN'), account('OPERATIONS_OFFICER'), account('OPERATIONS_OFFICER'),
  ]);
  const property = await prisma.property.create({ data: { reference: randomUUID(), name: 'Water fixture' } });
  const unit = await prisma.unit.create({ data: {
    reference: randomUUID(), propertyId: property.id, unitType: 'BEDSITTER', monthlyRent: 1000,
  } });
  await prisma.officerScopeGrant.create({ data: {
    userId: officer.id, propertyId: property.id, reason: 'Water fixture',
    grantedAt: new Date(0), expiresAt: new Date('2099-01-01T00:00:00Z'),
  } });

  const api = request(createApp());
  const propertyUrl = '/v1/api/water-meters/properties/' + property.id;
  const unitUrl = propertyUrl + '/units/' + unit.id;
  const post = (path: string, user = admin) => api.post(path).set('x-test-user', user.id);
  const get = (path: string, user = admin) => api.get(path).set('x-test-user', user.id);
  const input = { assignedOn: '2025-01-01', opening: '120.000' };
  const assign = (user = admin) => post(unitUrl + '/meters', user).send({ ...input, serial: randomUUID() });
  vi.stubEnv('WATER_METER_UAT_ENABLED', 'false');
  await get(propertyUrl).expect(404);
  vi.stubEnv('WATER_METER_UAT_ENABLED', 'true');
  await api.get(propertyUrl).expect(401);
  await get(unitUrl, stranger).expect(404);
  await get(unitUrl, officer).expect(200);
  await assign(officer).expect(403);
  const competing = await Promise.all([assign(), assign()]);
  expect(competing.map(result => result.status).sort()).toEqual([201, 409]);
  const meterId = competing.find(result => result.status === 201)!.body.id as string;

  const meterUrl = unitUrl + '/meters/' + meterId;
  const read = (readingOn: string, reading: string) =>
    post(meterUrl + '/readings', officer).send({ readingOn, reading });
  const january = (await read('2025-01-31', '128.000').expect(201)).body as { id: string };
  expect(january.id).toBeTruthy();
  expect((await read('2025-01-20', '125')).status).toBe(409);
  expect((await read('2025-02-28', '127')).status).toBe(409);
  expect((await read('2025-02-28', '134.500')).status).toBe(201);
  expect((await read('2025-04-30', '145.000')).status).toBe(201);
  const readingUrl = meterUrl + '/readings/' + january.id;
  const propose = (user = officer, reading = '126') => post(readingUrl + '/corrections', user).send({ reading, reason: 'Verified the register reading' });
  const proposalId = (await propose(admin).expect(201)).body.id as string;
  await propose().expect(409);
  const decide = (user: typeof admin, decision: string) => post(readingUrl + '/corrections/' + proposalId + '/decision', user)
    .send({ decision, reason: 'Verified the source register' });
  await decide(admin, 'APPROVED').expect(403);
  await decide(officer, 'APPROVED').expect(403);
  const pending = (await get(unitUrl).expect(200)).body;
  expect(pending.meters[0].readings.slice(0, 2).map((reading: { preview: { status: string } }) => reading.preview.status))
    .toEqual(['CORRECTION_PENDING', 'CORRECTION_PENDING']);
  await decide(otherAdmin, 'APPROVED').expect(200);
  await decide(otherAdmin, 'APPROVED').expect(409);
  const result = (await get(unitUrl).expect(200)).body;
  expect(result.billing).toBe('PREVIEW_ONLY');
  expect(result.meters[0].readings).toMatchObject([
    { litres: 128000, effectiveLitres: 126000, preview: { usageLitres: 6000 }, corrections: [{ decision: 'APPROVED' }] },
    { litres: 134500, effectiveLitres: 134500, preview: { usageLitres: 8500 } },
    { litres: 145000, effectiveLitres: 145000, preview: { usageLitres: null, status: 'MISSING_PERIOD_READING' } },
  ]);
  await expect(prisma.waterMeterReading.update({ where: { id: january.id }, data: { litres: 1 } })).rejects.toThrow();
  await post(meterUrl + '/retire').send({ retiredOn: '2025-04-30', closing: '146', reason: 'Meter replacement' }).expect(200);
  await post(unitUrl + '/meters').send({ serial: randomUUID(), assignedOn: '2025-04-29', opening: '0' }).expect(409);
  await post(unitUrl + '/meters').send({ serial: randomUUID(), assignedOn: '2025-04-30', opening: '0' }).expect(201);
  const audit = await prisma.auditLog.findMany({ where: { entityId: meterId, entity: 'WaterMeter' } });
  expect(audit.map(row => row.action)).toEqual(expect.arrayContaining([
    'WATER_METER_ASSIGNED', 'WATER_METER_READING_RECORDED', 'WATER_METER_CORRECTION_PROPOSED',
    'WATER_METER_CORRECTION_APPROVED', 'WATER_METER_RETIRED',
  ]));
}, 30000);
