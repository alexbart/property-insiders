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

it('shows property maintenance summaries only to current owners and scoped staff', async () => {
  const f = await fixture();
  const requestId = (await f.send().expect(201)).body.id as string;
  const account = await user('LANDLORD');
  const outsider = await user('LANDLORD');
  const landlord = await prisma.landlord.create({ data: {
    userId: account.id, type: 'INDIVIDUAL', name: 'Maintenance owner fixture',
  } });
  await prisma.ownershipShare.create({ data: {
    landlordId: landlord.id, propertyId: f.property.id, percentage: 100, startDate: day(-2),
  } });
  const path = '/v1/api/property-maintenance/requests/' + requestId;
  const summary = (await app.get(path).set('x-test-user', account.id).expect(200)).body;
  expect(summary).toMatchObject({ id: requestId, propertyId: f.property.id, status: 'SUBMITTED' });
  expect(summary).not.toHaveProperty('description');
  expect(summary).not.toHaveProperty('leaseId');
  await app.get(path).set('x-test-user', outsider.id).expect(404);
  await app.get(path).set('x-test-user', f.manager.id).expect(404);
  for (const role of ['FINANCE_OFFICER', 'AGENT']) {
    const staffAccount = await user(role);
    const staffSummary = (await app.get(path).set('x-test-user', staffAccount.id).expect(200)).body;
    expect(staffSummary).toEqual(summary);
    await app.post(path + '/approve').set('x-test-user', staffAccount.id).expect(404);
  }
  const history = (await app.get(path + '/history').set('x-test-user', account.id).expect(200)).body;
  expect(history.items[0]).not.toHaveProperty('tenantMessage');
});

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

it('returns only explicitly tenant-visible explanations, including after move-out', async () => {
  const f = await fixture();
  const saved = (await f.send().expect(201)).body;
  const path = '/requests/' + saved.id;
  const staff = (action: string) =>
    app.post(admin + path + '/' + action).set('x-test-user', f.staff.id);
  const history = (actor: string, root = tenancy, suffix = '') =>
    app.get(root + path + '/history' + suffix).set('x-test-user', actor);
  await staff('review')
    .send({ expectedRevision: 0, reason: 'Internal investigative details' })
    .expect(200);
  await staff('reject')
    .send({ expectedRevision: 1, reason: 'Internal only' })
    .expect(400);
  const decision = {
    expectedRevision: 1,
    reason: 'Restricted contractor details',
    tenantMessage: 'This issue belongs to another service.',
  };
  const error = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    await staff('reject').send(decision).expect(500);
  } finally {
    error.mockRestore();
  }
  expect(
    await prisma.maintenanceRequest.findUnique({ where: { id: saved.id } }),
  ).toMatchObject({ status: 'UNDER_REVIEW', revision: 1 });
  expect(
    await prisma.maintenanceRequestEvent.count({
      where: { requestId: saved.id },
    }),
  ).toBe(2);
  await staff('reject').send(decision).expect(200);

  const result = (
    await history(f.account.id, tenancy, '?limit=1&afterRevision=0').expect(200)
  ).body;
  expect(result).toMatchObject({
    items: [{ revision: 1, status: 'UNDER_REVIEW', tenantMessage: null }],
    nextRevision: 1,
  });
  expect(result.items[0]).not.toHaveProperty('reason');
  const page = (
    await history(f.account.id, tenancy, '?limit=1&afterRevision=1').expect(200)
  ).body;
  expect(page).toMatchObject({
    items: [
      {
        revision: 2,
        status: 'REJECTED',
        tenantMessage: decision.tenantMessage,
      },
    ],
    nextRevision: null,
  });
  expect(page.items[0]).not.toHaveProperty('reason');

  const staffEvents = (await history(f.staff.id, admin).expect(200)).body.items;
  expect(staffEvents[1]).toMatchObject({
    reason: 'Internal investigative details',
    actorId: f.staff.id,
  });
  expect(staffEvents[2]).toMatchObject({
    reason: decision.reason,
    tenantMessage: decision.tenantMessage,
    actorId: f.staff.id,
    requestCorrelationId: expect.any(String),
  });
  await prisma.lease.update({
    where: { id: f.lease.id },
    data: {
      status: 'TERMINATED',
      actualEndDate: day(-1),
      terminatedAt: new Date(),
    },
  });
  const former = (await history(f.account.id).expect(200)).body.items;
  expect(former).toHaveLength(3);
  expect(former.every((entry: object) => !Object.hasOwn(entry, 'reason'))).toBe(
    true,
  );
  expect(former[2].tenantMessage).toBe(decision.tenantMessage);
  await prisma.tenant.update({
    where: { id: f.tenant.id },
    data: { userId: null },
  });
  await prisma.tenant.update({
    where: { id: f.tenant.id },
    data: { userId: f.account.id },
  });
  await history(f.account.id).expect(404);
});

it('keeps legacy reasons and all approval and readiness explanations private', async () => {
  const f = await fixture();
  const saved = (await f.send().expect(201)).body;
  const path = '/requests/' + saved.id;
  const staff = (action: string) =>
    app.post(admin + path + '/' + action).set('x-test-user', f.staff.id);
  await staff('review')
    .send({ expectedRevision: 0, tenantMessage: 'Publication is forbidden' })
    .expect(400);
  await staff('review')
    .send({ expectedRevision: 0, reason: 'Staff classification' })
    .expect(200);
  await staff('approve')
    .send({ expectedRevision: 1, reason: 'Staff approval' })
    .expect(200);
  const alerts = tenancy + '/notifications';
  expect((await app.get(alerts).set('x-test-user', f.account.id).expect(200)).body)
    .toEqual({ approved: [saved.id], dispatched: [] });
  const outsider = await fixture();
  expect((await app.get(alerts).set('x-test-user', outsider.account.id).expect(200)).body)
    .toEqual({ approved: [], dispatched: [] });
  await staff('ready')
    .send({ expectedRevision: 2, reason: 'Staff work order preparation' })
    .expect(200);
  await prisma.maintenanceRequestEvent.create({
    data: {
      requestId: saved.id,
      revision: 4,
      actorId: f.staff.id,
      requestCorrelationId: randomUUID(),
      previousStatus: 'UNDER_REVIEW',
      status: 'REJECTED',
      reason: 'Legacy ambiguous reason',
    },
  });
  const tenantEvents = (
    await app
      .get(tenancy + path + '/history')
      .set('x-test-user', f.account.id)
      .expect(200)
  ).body.items;
  expect(tenantEvents).toHaveLength(5);
  expect(
    tenantEvents.every(
      (entry: { tenantMessage: string | null }) =>
        !Object.hasOwn(entry, 'reason') && entry.tenantMessage === null,
    ),
  ).toBe(true);
  const adminEvents = (
    await app
      .get(admin + path + '/history')
      .set('x-test-user', f.staff.id)
      .expect(200)
  ).body.items;
  expect(
    adminEvents.slice(1).map((entry: { reason: string }) => entry.reason),
  ).toEqual([
    'Staff classification',
    'Staff approval',
    'Staff work order preparation',
    'Legacy ambiguous reason',
  ]);
});
