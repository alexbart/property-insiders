import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';
import { splitPreview } from '../src/modules/water-meters/usage-preview';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: req.header('x-test-subject') ?? id };
    next();
  },
}));
afterEach(() => vi.unstubAllEnvs());

it('holds intervals at an unverified lease boundary or across a rate change', () => {
  const leases = [{ id: 'lease', start: '2025-02-01', end: '2025-03-01' }];
  expect(splitPreview('2025-01-01', '2025-02-01', 5000, leases, [], []))
    .toMatchObject({ occupancy: 'HANDOVER_REQUIRED', estimateMinor: null });
  expect(splitPreview('2025-01-01', '2025-02-01', 5000, [], [], [
    { effectiveFrom: new Date('2025-01-15'), minorPerM3: 7500 },
  ])).toMatchObject({ occupancy: 'VACANT', rateChanges: true, estimateMinor: null });
});

async function account(role: string) {
  const token = randomUUID();
  const assignment = await prisma.role.findUniqueOrThrow({ where: { name: role } });
  return prisma.user.create({
    data: { email: token + '@example.test', supabaseId: token, status: 'ACTIVE', userRoles: { create: { roleId: assignment.id } } },
  });
}

it('enforces scope and one active meter, preserves correction history, and previews measured usage only', async () => {
  await authorizationService.seedRolesAndPermissions();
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
  const post = (path: string, user = admin) => api.post(path).set('x-test-user', user.id).set('x-test-subject', user.supabaseId!);
  const get = (path: string, user = admin) => api.get(path).set('x-test-user', user.id).set('x-test-subject', user.supabaseId!);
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
  const [owner, formerOwner] = await Promise.all([account('LANDLORD'), account('LANDLORD')]);
  for (const [actor, endDate] of [[owner, null], [formerOwner, new Date('2025-02-01')]] as const) {
    const landlord = await prisma.landlord.create({ data: { userId: actor.id, type: 'INDIVIDUAL', name: actor.email } });
    await prisma.ownershipShare.create({ data: {
      landlordId: landlord.id, propertyId: property.id, percentage: 25,
      startDate: new Date('2025-01-01'), endDate,
    } });
  }
  vi.stubEnv('WATER_METER_REVIEW_UAT_ENABLED', 'true');
  const ownerUrl = unitUrl.replace('/water-meters/', '/water-meters/landlord/');
  const ownerHistory = (await get(ownerUrl, owner).expect(200)).body;
  expect(ownerHistory.billing).toBe('PREVIEW_ONLY');
  expect(ownerHistory.meters[0].readings[1]).toMatchObject({
    effectiveLitres: 134500, preview: { estimateMinor: 59500 },
  });
  expect(ownerHistory.meters[0].readings[0]).not.toHaveProperty('recordedBy');
  expect(ownerHistory.meters[0].readings[0]).not.toHaveProperty('corrections');
  await get(ownerUrl, formerOwner).expect(404);
  await get(ownerUrl.replace(unit.id, randomUUID()), owner).expect(404);
  await get(ownerUrl, officer).expect(403);
  vi.stubEnv('WATER_METER_REVIEW_UAT_ENABLED', 'false');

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

it.each(['uat', 'production'] as const)('reviews private photographed handovers with dated tariffs in %s', async (environment) => {
  const production = environment === 'production';
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('VITE_HOSTED_UAT', production ? 'false' : 'true');
  vi.stubEnv('WATER_METER_UAT_ENABLED', 'true');
  vi.stubEnv('WATER_METER_REVIEW_UAT_ENABLED', 'true');
  vi.stubEnv('WATER_METER_ENABLED', 'true');
  vi.stubEnv('WATER_METER_REVIEW_ENABLED', 'true');
  await authorizationService.seedRolesAndPermissions();
  const [admin, manager, caretaker, outside] = await Promise.all([
    account('ADMIN'), account('PROPERTY_MANAGER'), account('CARETAKER'), account('PROPERTY_MANAGER'),
  ]);
  const property = await prisma.property.create({ data: { reference: randomUUID(), name: 'Water review fixture' } });
  const unit = await prisma.unit.create({ data: {
    reference: randomUUID(), propertyId: property.id, unitType: 'BEDSITTER', monthlyRent: 1000,
  } });
  await prisma.propertyManagementAssignment.createMany({ data: [
    { userId: manager.id, staffRole: 'PROPERTY_MANAGER' }, { userId: caretaker.id, staffRole: 'CARETAKER' },
  ].map(grant => ({
    ...grant, propertyId: property.id, approvedById: admin.id, identityRevision: 0, capabilities: ['READ'],
    startsAt: new Date('2025-01-01T00:00:00Z'), endsAt: new Date('2099-01-01T00:00:00Z'), evidenceReference: 'UAT review scope',
  })) });
  const tenant = await prisma.tenant.create({
    data: { firstName: 'Test', lastName: 'Resident', reference: randomUUID(), phoneNumber: '+254700000123' },
  });
  const lease = await prisma.lease.create({ data: {
    tenantId: tenant.id, unitId: unit.id, leaseType: 'FIXED_TERM', status: 'EXPIRED', reference: randomUUID(),
    startDate: new Date('2025-01-10'), endDate: new Date('2025-02-15'), monthlyRent: '1000', rentDueDay: 1, depositAmount: '0',
  } });
  const meter = await prisma.waterMeter.create({ data: {
    unitId: unit.id, serial: randomUUID(), assignedOn: new Date('2025-01-01'), openingLitres: 120000,
  } });
  const app = request(createApp());
  const scope = '/v1/api/water-meters';
  const propertyUrl = scope + '/properties/' + property.id;
  const unitUrl = propertyUrl + '/units/' + unit.id;
  const queue = unitUrl + '/meters/' + meter.id + '/submissions';
  const post = (path: string, user: typeof admin) => app.post(path).set('x-test-user', user.id).set('x-test-subject', user.supabaseId!);
  const get = (path: string, user: typeof admin) => app.get(path).set('x-test-user', user.id).set('x-test-subject', user.supabaseId!);
  if (production) {
    vi.stubEnv('WATER_METER_ENABLED', 'false');
    await get(propertyUrl, admin).expect(404);
    vi.stubEnv('WATER_METER_ENABLED', 'true');
    vi.stubEnv('WATER_METER_REVIEW_ENABLED', 'false');
    const gated = await get(propertyUrl, admin).expect(200);
    expect(gated.body).toMatchObject({ review: false, canCaptureDirect: false });
    await post(queue, caretaker).send({}).expect(404);
    await post(unitUrl + '/meters/' + meter.id + '/readings', admin).send({}).expect(404);
    vi.stubEnv('WATER_METER_REVIEW_ENABLED', 'true');
  }
  const photo = (await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } }).png().toBuffer()).toString('base64');
  const submit = (kind: string, readingOn: string, reading: string, user = caretaker) =>
    post(queue, user).send({ kind, readingOn, reading, photo, ...(kind === 'MONTHLY' ? {} : { leaseId: lease.id }) });
  const review = (id: string, actor: typeof admin, decision = 'APPROVED') =>
    post(queue + '/' + id + '/decision', actor).send({ decision, reason: 'Compared the meter photo with the display value' });

  expect((await get(scope, caretaker).expect(200)).body.items).toEqual([expect.objectContaining({ id: property.id })]);
  await submit('MOVE_IN', '2025-01-10', '125', outside).expect(404);
  await submit('MOVE_IN', '2025-01-11', '125').expect(400);
  await post(queue, caretaker).send({ kind: 'MONTHLY', readingOn: '2025-01-20', reading: '125', photo: 'abcd' }).expect(400);
  const moveIn = (await submit('MOVE_IN', '2025-01-10', '125').expect(201)).body;
  expect(moveIn).not.toHaveProperty('photo');
  const alerts = scope + '/notifications';
  const notice = { id: moveIn.id, propertyId: property.id, unitId: unit.id };
  expect((await get(alerts, manager).expect(200)).body).toEqual({ pending: [notice], approved: [] });
  expect((await get(alerts, outside).expect(200)).body).toEqual({ pending: [], approved: [] });
  expect((await get(alerts, caretaker).expect(200)).body).toEqual({ pending: [], approved: [] });
  expect((await get(unitUrl, manager).expect(200)).body.meters[0].readings).toHaveLength(0);
  await review(moveIn.id, caretaker).expect(403);
  await review(moveIn.id, outside).expect(404);
  await get(queue + '/' + moveIn.id + '/photo', outside).expect(404);
  await get(queue + '/' + moveIn.id + '/photo', manager).expect('Content-Type', /image\/jpeg/).expect(200);
  await submit('MOVE_IN', '2025-01-10', '125').expect(409);
  await review(moveIn.id, manager).expect(200);
  expect((await get(alerts, manager).expect(200)).body).toEqual({ pending: [], approved: [] });
  expect((await get(alerts, caretaker).expect(200)).body).toEqual({ pending: [], approved: [notice] });
  await review(moveIn.id, admin).expect(409);

  const month = (await submit('MONTHLY', '2025-01-31', '130').expect(201)).body;
  await review(month.id, admin).expect(200);
  const moveOut = (await submit('MOVE_OUT', '2025-02-15', '135').expect(201)).body;
  await review(moveOut.id, manager).expect(200);
  const after = (await submit('MONTHLY', '2025-02-28', '140').expect(201)).body;
  await review(after.id, admin).expect(200);
  const result = (await get(unitUrl, admin).expect(200)).body;
  expect(result.billing).toBe('PREVIEW_ONLY');
  expect(result.meters[0].readings.map((row: { preview: object }) => row.preview)).toMatchObject([
    { occupancy: 'VACANT', usageLitres: 5000, estimateMinor: 35000 },
    { occupancy: 'OCCUPIED', usageLitres: 5000, estimateMinor: 35000 },
    { occupancy: 'OCCUPIED', usageLitres: 5000, estimateMinor: 35000 },
    { occupancy: 'VACANT', usageLitres: 5000, estimateMinor: 35000 },
  ]);
  const tariff = { rate: '75.50', effectiveFrom: '2090-01-01', reason: 'Synthetic future rate' };
  await post(propertyUrl + '/tariffs', manager).send(tariff).expect(403);
  await post(propertyUrl + '/tariffs', admin).send(tariff).expect(201);
  await post(propertyUrl + '/tariffs', admin).send(tariff).expect(409);
  const updated = (await get(unitUrl, manager).expect(200)).body;
  expect(updated.rates).toMatchObject([{ minorPerM3: 7550 }]);
  expect(updated.meters[0].readings[0].preview.estimateMinor).toBe(35000);
  expect((await prisma.auditLog.findMany({ where: { entityId: meter.id, action: 'WATER_METER_READING_APPROVED' } })).length).toBe(4);
}, 30000);
