import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';
import { auditService } from '../src/modules/audit/audit.service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const app = request(createApp());
const staff = '/v1/api/operations/listing-enquiries';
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
async function property() {
  return prisma.property.create({
    data: {
      reference: randomUUID(),
      name: 'Enquiry test parcel',
      status: 'ACTIVE',
      type: 'LAND_PARCEL',
    },
  });
}

it('receives enquiries and completes scoped assignments despite a slow assignee lookup', async () => {
  const admin = await user('ADMIN');
  const manager = await user('PROPERTY_MANAGER');
  const outsider = await user('PROPERTY_MANAGER');
  const tenant = await user('TENANT');
  const parcel = await property();
  const otherParcel = await property();
  const listing = await prisma.publicListing.create({
    data: {
      kind: 'LAND',
      propertyId: parcel.id,
      title: 'Synthetic test land',
      description: 'Public description',
      area: 'Test area',
      price: '500000',
      acreage: '0.5',
      status: 'PUBLISHED',
      publishedAt: new Date(),
    },
  });
  const path = '/v1/api/public/listings/' + listing.id + '/enquiries';
  const callback = {
    name: 'Synthetic Customer',
    channel: 'CALLBACK',
    contact: '+254 (700) 000-111',
    message: 'Please call about the parcel',
    callbackWindow: 'Weekdays after 14:00',
  };
  const email = {
    name: 'Synthetic Customer',
    channel: 'EMAIL',
    contact: 'UAT@EXAMPLE.TEST',
  };
  const send = (body: object, key = randomUUID()) =>
    app.post(path).set('Idempotency-Key', key).send(body);
  const get = (suffix: string, actor: string) =>
    app.get(staff + suffix).set('x-test-user', actor);
  const change = (id: string, actor: string, body: object) =>
    app
      .post(staff + '/' + id + '/actions')
      .set('x-test-user', actor)
      .send(body);

  await app.get(staff).expect(401);
  await get('', tenant.id).expect(403);
  await send({ ...email, callbackWindow: 'Tomorrow' }).expect(400);
  await send({ ...callback, contact: 'not a number' }).expect(400);
  const key = randomUUID();
  const responses = await Promise.all([
    send(callback, key),
    send(callback, key),
  ]);
  expect(responses.map((result) => result.status).sort()).toEqual([200, 201]);
  const callbackId: string = responses[0]!.body.reference;
  expect(responses[1]!.body).toEqual({ reference: callbackId });
  await send({ ...callback, message: 'Changed message' }, key).expect(409);
  const emailId: string = (await send(email).expect(201)).body.reference;
  const current = (await get('', admin.id).expect(200)).body.enquiries;
  expect(
    current.find((row: { id: string }) => row.id === callbackId),
  ).not.toHaveProperty('contact');
  expect((await get('/' + emailId, admin.id).expect(200)).body.contact).toBe(
    'uat@example.test',
  );

  const dates = {
    startsAt: new Date(Date.now() - 60000),
    endsAt: new Date(Date.now() + 3600000),
  };
  const assignable = (userId: string, propertyId: string) =>
    prisma.propertyManagementAssignment.create({
      data: {
        ...dates,
        userId,
        propertyId,
        staffRole: 'PROPERTY_MANAGER',
        capabilities: ['READ', 'LISTING_ENQUIRY'],
        identityRevision: 0,
        approvedById: admin.id,
        evidenceReference: 'Synthetic test',
      },
    });
  const assignment = await assignable(manager.id, parcel.id);
  const unrelated = await assignable(outsider.id, otherParcel.id);
  await change(callbackId, admin.id, {
    action: 'ASSIGN',
    revision: 0,
    assignmentId: unrelated.id,
  }).expect(404);
  expect((await get('', manager.id).expect(200)).body.enquiries).toEqual([]);
  const options = await get(
    '/' + callbackId + '/eligible-assignments',
    admin.id,
  ).expect(200);
  expect(options.body.assignments.map((row: { id: string }) => row.id)).toEqual(
    [assignment.id],
  );
  const resolvePermissions = authorizationService.getUserPermissionsInTransaction.bind(authorizationService);
  const slowAssignee = vi.spyOn(authorizationService, 'getUserPermissionsInTransaction')
    .mockImplementation(async (tx, userId) => {
      if (userId === manager.id) await delay(5100);
      return resolvePermissions(tx, userId);
    });
  try {
    const assigned = await change(callbackId, admin.id, {
      action: 'ASSIGN',
      revision: 0,
      assignmentId: assignment.id,
    }).expect(200);
    expect(assigned.body).toMatchObject({ assignmentId: assignment.id, revision: 1, status: 'ASSIGNED' });
  } finally {
    slowAssignee.mockRestore();
  }
  await get('/' + callbackId, outsider.id).expect(404);
  await get('/' + emailId, manager.id).expect(404);
  expect(
    (await get('?status=ASSIGNED', manager.id).expect(200)).body.enquiries,
  ).toHaveLength(1);
  expect(
    (await get('/' + callbackId, manager.id).expect(200)).body.contact,
  ).toBe('+254700000111');
  await change(callbackId, manager.id, {
    action: 'ASSIGN',
    revision: 1,
    assignmentId: unrelated.id,
  }).expect(403);
  await change(callbackId, manager.id, {
    action: 'EMAIL_RECORDED',
    revision: 1,
    outcome: 'STAFF_REPORTED_SENT',
  }).expect(409);
  const attempt = {
    action: 'CALLBACK',
    revision: 1,
    outcome: 'REACHED',
    note: 'Internal note',
    followUpAt: '2027-01-01T10:00:00+03:00',
  };
  const auditFailure = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Forced audit failure'));
  try {
    await change(callbackId, manager.id, attempt).expect(500);
  } finally {
    auditFailure.mockRestore();
  }
  const completed = await change(callbackId, manager.id, attempt).expect(200);
  expect(completed.body).toMatchObject({
    status: 'IN_PROGRESS',
    revision: 2,
    followUpAt: '2027-01-01T07:00:00.000Z',
  });
  await change(callbackId, manager.id, attempt).expect(409);
  await change(emailId, admin.id, {
    action: 'EMAIL_RECORDED',
    revision: 0,
    outcome: 'STAFF_REPORTED_SENT',
  }).expect(200);
  await prisma.propertyManagementAssignment.update({
    where: { id: assignment.id },
    data: { revokedAt: new Date() },
  });
  await get('/' + callbackId, manager.id).expect(404);
  await change(callbackId, manager.id, {
    action: 'CLOSE',
    revision: 2,
    outcome: 'RESOLVED',
  }).expect(404);
  await change(callbackId, admin.id, {
    action: 'CLOSE',
    revision: 2,
    outcome: 'RESOLVED',
  }).expect(200);

  await prisma.publicListing.update({
    where: { id: listing.id },
    data: { status: 'WITHDRAWN' },
  });
  await send(email).expect(404);
  await get('/' + emailId, admin.id).expect(200);
  const audit = await prisma.auditLog.findMany({
    where: { entity: 'ListingEnquiry', entityId: callbackId },
  });
  expect(audit.map((row) => row.action).sort()).toEqual([
    'LISTING_ENQUIRY_ASSIGN',
    'LISTING_ENQUIRY_CALLBACK',
    'LISTING_ENQUIRY_CLOSE',
    'LISTING_ENQUIRY_SUBMITTED',
  ]);
  expect(JSON.stringify(audit)).not.toContain('Internal note');
  expect(JSON.stringify(audit)).not.toContain('700000111');
}, 20000);
