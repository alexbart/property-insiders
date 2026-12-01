import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
const tenancy = '/v1/api/tenant/maintenance';
const admin = '/v1/api/admin/maintenance';
const day = (offset: number) =>
  new Date(nairobiDate(new Date(Date.now() + offset * 86400000)));
const app = request(createApp());

async function user(role: string) {
  const id = randomUUID();
  const grant = await prisma.role.upsert({
    where: { name: role },
    create: { name: role },
    update: {},
  });
  return prisma.user.create({
    data: {
      id,
      supabaseId: id,
      email: id + '@example.test',
      userRoles: { create: { roleId: grant.id } },
    },
  });
}

async function fixture() {
  const account = await user('TENANT');
  const manager = await user('PROPERTY_MANAGER');
  const staff = await user('ADMIN');
  const property = await prisma.property.create({
    data: { reference: randomUUID(), name: 'Test property' },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference: randomUUID(),
      unitType: 'ONE_BEDROOM',
      status: 'OCCUPIED',
      monthlyRent: '100',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      userId: account.id,
      reference: randomUUID(),
      firstName: 'Test',
      lastName: 'Tenant',
      phoneNumber: '+254700000123',
    },
  });
  const lease = await prisma.lease.create({
    data: {
      reference: randomUUID(),
      tenantId: tenant.id,
      unitId: unit.id,
      leaseType: 'PERIODIC',
      status: 'ACTIVE',
      startDate: day(-5),
      moveInDate: day(-4),
      activatedAt: day(-5),
      monthlyRent: '100',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  const body = {
    leaseId: lease.id,
    title: 'Water leak',
    description: 'Kitchen tap keeps leaking',
    category: 'PLUMBING',
  };
  const send = (key = randomUUID(), input = body) =>
    app
      .post(tenancy + '/requests')
      .set('x-test-user', account.id)
      .set('Idempotency-Key', key)
      .send(input);
  return { account, manager, staff, property, unit, tenant, lease, body, send };
}

it('isolates tenant history, preserves submission attribution and invalidates a restored account link', async () => {
  const f = await fixture();
  const outsider = await fixture();
  await outsider.send(randomUUID(), f.body).expect(404);
  const saved = (await f.send().expect(201)).body;
  const path = '/requests/' + saved.id;
  await app
    .get(tenancy + path)
    .set('x-test-user', outsider.account.id)
    .expect(404);
  await app
    .get(tenancy + '/requests?cursor=' + saved.id)
    .set('x-test-user', outsider.account.id)
    .expect(404);
  await app
    .get(admin + '/requests')
    .set('x-test-user', f.manager.id)
    .expect(403);
  await app
    .get(admin + '/requests?propertyId=' + outsider.property.id)
    .set('x-test-user', f.staff.id)
    .expect(200)
    .expect((result) => expect(result.body.items).toHaveLength(0));
  const changedIdentity = randomUUID();
  await prisma.user.update({
    where: { id: f.account.id },
    data: { supabaseId: changedIdentity },
  });
  await prisma.user.update({
    where: { id: f.account.id },
    data: { supabaseId: f.account.id },
  });
  await app
    .get(tenancy + path)
    .set('x-test-user', f.account.id)
    .expect(404);
  const replacement = (await f.send().expect(201)).body;
  const replacementPath = '/requests/' + replacement.id;
  await prisma.lease.update({
    where: { id: f.lease.id },
    data: {
      status: 'TERMINATED',
      actualEndDate: day(-1),
      terminatedAt: new Date(),
    },
  });
  await prisma.unit.update({
    where: { id: f.unit.id },
    data: { propertyId: outsider.property.id },
  });
  await app
    .get(tenancy + replacementPath)
    .set('x-test-user', f.account.id)
    .expect(200)
    .expect((result) => expect(result.body.propertyId).toBe(f.property.id));
  await app
    .get(tenancy + replacementPath + '/history')
    .set('x-test-user', f.account.id)
    .expect(200);
  await app
    .post(tenancy + replacementPath + '/cancel')
    .set('x-test-user', f.account.id)
    .send({ expectedRevision: 0, reason: 'Stop' })
    .expect(409);
  await prisma.tenant.update({
    where: { id: f.tenant.id },
    data: { userId: null },
  });
  await app
    .get(tenancy + replacementPath)
    .set('x-test-user', f.account.id)
    .expect(404);
  await prisma.tenant.update({
    where: { id: f.tenant.id },
    data: { userId: f.account.id },
  });
  await app
    .get(tenancy + replacementPath)
    .set('x-test-user', f.account.id)
    .expect(404);
});

it('fails closed when evidence is missing or contradictory and accepts a separately verified renewal', async () => {
  const f = await fixture();
  await prisma.lease.update({
    where: { id: f.lease.id },
    data: { moveInDate: null },
  });
  await f.send().expect(409);
  await prisma.lease.update({
    where: { id: f.lease.id },
    data: { moveInDate: day(-4), status: 'EXPIRED', endDate: day(-1) },
  });
  const renewal = await prisma.lease.create({
    data: {
      reference: randomUUID(),
      tenantId: f.tenant.id,
      unitId: f.unit.id,
      leaseType: 'PERIODIC',
      status: 'ACTIVE',
      startDate: day(0),
      moveInDate: day(0),
      activatedAt: new Date(),
      monthlyRent: '100',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  await f.send(randomUUID(), { ...f.body, leaseId: renewal.id }).expect(201);
  const conflict = await prisma.lease.create({
    data: {
      reference: randomUUID(),
      tenantId: f.tenant.id,
      unitId: f.unit.id,
      leaseType: 'PERIODIC',
      status: 'DRAFT',
      startDate: day(0),
      moveInDate: day(0),
      monthlyRent: '100',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  await prisma.lease.update({
    where: { id: conflict.id },
    data: {
      status: 'TERMINATED',
      activatedAt: new Date(),
      terminatedAt: new Date(),
      actualEndDate: day(0),
    },
  });
  await f.send(randomUUID(), { ...f.body, leaseId: renewal.id }).expect(409);
});

it('serializes idempotent retries and raced decisions, rolls back audit failures, and leaves finance untouched', async () => {
  const f = await fixture();
  const financialCounts = async () =>
    Promise.all([
      prisma.rentCharge.count(),
      prisma.payment.count(),
      prisma.paymentAllocation.count(),
      prisma.financialAdjustment.count(),
      prisma.penaltyEntry.count(),
      prisma.reversal.count(),
    ]);
  const before = await financialCounts();
  const key = randomUUID();
  const error = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await f.send(key).expect(500);
  } finally {
    error.mockRestore();
  }
  expect(
    await prisma.maintenanceRequest.count({
      where: { submitterId: f.account.id },
    }),
  ).toBe(0);
  const replies = await Promise.all([f.send(key), f.send(key)]);
  expect(replies.map((reply) => reply.status).sort()).toEqual([200, 201]);
  expect(replies[0]?.body.id).toBe(replies[1]?.body.id);
  await f.send(key, { ...f.body, title: 'Other issue' }).expect(409);
  const path = '/requests/' + replies[0]?.body.id;
  await app
    .post(admin + path + '/review')
    .set('x-test-user', f.staff.id)
    .send({ expectedRevision: 0, priority: 'HIGH' })
    .expect(200);
  const responses = await Promise.all([
    app
      .post(admin + path + '/approve')
      .set('x-test-user', f.staff.id)
      .send({ expectedRevision: 1 }),
    app
      .post(tenancy + path + '/cancel')
      .set('x-test-user', f.account.id)
      .send({ expectedRevision: 1, reason: 'Resolved' }),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([
    200, 409,
  ]);
  expect(
    await prisma.maintenanceRequestEvent.count({
      where: { requestId: replies[0]?.body.id },
    }),
  ).toBe(3);
  expect(
    await prisma.auditLog.count({
      where: { entity: 'MaintenanceRequest', entityId: replies[0]?.body.id },
    }),
  ).toBe(3);
  expect(await financialCounts()).toEqual(before);
});
