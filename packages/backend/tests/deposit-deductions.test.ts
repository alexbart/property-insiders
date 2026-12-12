import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
afterEach(() => vi.unstubAllEnvs());

it('scopes deposit statements, verifies delivery and the balance, and enforces independent dispute review and approval', async () => {
  vi.stubEnv('VITE_HOSTED_UAT', 'true');
  await authorizationService.seedRolesAndPermissions();
  async function account(roles: string[]) {
    const id = randomUUID();
    const assignments = await prisma.role.findMany({
      where: { name: { in: roles } },
    });
    return prisma.user.create({
      data: {
        id,
        supabaseId: id,
        status: 'ACTIVE',
        email: id + '@example.test',
        userRoles: { create: assignments.map((role) => ({ roleId: role.id })) },
      },
    });
  }
  const [caretaker, tenantUser, unrelated, finance, manager, admin, landlord] =
    await Promise.all([
      account(['CARETAKER', 'ADMIN']),
      account(['TENANT']),
      account(['TENANT']),
      account(['FINANCE_OFFICER']),
      account(['PROPERTY_MANAGER', 'ADMIN']),
      account(['ADMIN']),
      account(['LANDLORD']),
    ]);
  const property = await prisma.property.create({
    data: { reference: randomUUID(), name: 'Deposit UAT synthetic property' },
  });
  const owner = await prisma.landlord.create({
    data: { userId: landlord.id, name: 'Synthetic owner', type: 'INDIVIDUAL' },
  });
  const api = request(createApp());
  const header = 'x-test-user';
  const today = new Date().toISOString().slice(0, 10);
  const endDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const ownershipPath = '/v1/api/properties/' + property.id + '/owners';
  const share = {
    landlordId: owner.id,
    percentage: 1,
    startDate: today + 'T00:00:00.000Z',
    endDate,
    notes: 'Synthetic end-dated ownership for deposit UAT',
  };
  const nonAdminManager = await account(['PROPERTY_MANAGER']);
  await api.post(ownershipPath).set(header, nonAdminManager.id).send(share).expect(403);
  await api.post(ownershipPath).set(header, admin.id)
    .send({ ...share, endDate: '2000-01-01T00:00:00.000Z' }).expect(400);
  const ownership = await api.post(ownershipPath).set(header, admin.id).send(share).expect(201);
  expect(ownership.body.endDate).toBe(endDate);
  expect(await prisma.auditLog.count({
    where: { entityId: ownership.body.id, action: 'OWNERSHIP_CREATED' },
  })).toBe(1);
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference: randomUUID(),
      unitType: 'ONE_BEDROOM',
      monthlyRent: 1000,
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      userId: tenantUser.id,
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
      status: 'TERMINATED',
      startDate: new Date('2026-01-01'),
      actualEndDate: new Date('2026-02-01'),
      monthlyRent: 1000,
      depositAmount: 2000,
      rentDueDay: 1,
    },
  });
  for (const [user, role] of [
    [caretaker, 'CARETAKER'],
    [manager, 'PROPERTY_MANAGER'],
  ] as const) {
    await prisma.propertyManagementAssignment.create({
      data: {
        userId: user.id,
        propertyId: property.id,
        staffRole: role,
        identityRevision: user.maintenanceIdentityRevision,
        capabilities: ['READ', role === 'CARETAKER' ? 'EXECUTE' : 'VERIFY'],
        startsAt: new Date(Date.now() - 60000),
        endsAt: new Date(Date.now() + 3600000),
        approvedById: admin.id,
        evidenceReference: 'Synthetic staff assignment',
      },
    });
  }
  const root = '/v1/api/deposit-deductions';
  const body = {
    leaseReference: lease.reference,
    items: [
      {
        note: 'Synthetic damage note',
        costReference: 'Synthetic quote',
        amountMinor: 10_000,
      },
    ],
  };
  await api.get(root).expect(401);
  const options = root + '/options';
  await api.get(options).set(header, manager.id).expect(403);
  const scoped = await api
    .get(options)
    .set(header, caretaker.id)
    .query({ q: lease.reference })
    .expect(200);
  expect(scoped.body.options).toEqual([
    { id: lease.reference, label: expect.stringContaining(lease.reference) },
  ]);
  const unassigned = await account(['CARETAKER']);
  const outside = await api
    .get(options)
    .set(header, unassigned.id)
    .query({ q: lease.reference })
    .expect(200);
  expect(outside.body.options).toEqual([]);
  await api
    .get(options)
    .set(header, unassigned.id)
    .query({ leaseReference: lease.reference })
    .expect(404);
  const reference = lease.reference + '-DMG-001';
  const report = await prisma.leaseDamageReport.create({
    data: {
      leaseId: lease.id,
      reference,
      sequence: 1,
      description: 'Synthetic picker evidence',
      recordedBy: admin.id,
      recorder: 'Synthetic admin',
      photo: Buffer.from([1]),
    },
  });
  const reports = await api
    .get(options)
    .set(header, caretaker.id)
    .query({ leaseReference: lease.reference, q: 'picker' })
    .expect(200);
  expect(reports.body.options).toEqual([
    { id: report.id, label: expect.stringContaining(reference) },
  ]);
  const chargeCount = await prisma.rentCharge.count();
  const recordAudit = auditService.logInTransaction.bind(auditService);
  const delayedAudit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockImplementationOnce(async (tx, params) => {
      if (params.action !== 'DEPOSIT_DEDUCTION_SUBMITTED')
        throw Error('Expected submission audit');
      // An in-flight database operation can exceed Prisma's default 5-second budget on hosted UAT.
      await tx.$executeRaw`SELECT pg_sleep(5.25)`;
      return recordAudit(tx, params);
    });
  const created = await Promise.resolve(
    api.post(root).set(header, caretaker.id).send(body),
  ).finally(() => delayedAudit.mockRestore());
  expect(created.status).toBe(201);
  expect(
    await prisma.auditLog.count({
      where: {
        entityId: created.body.id,
        action: 'DEPOSIT_DEDUCTION_SUBMITTED',
      },
    }),
  ).toBe(1);
  const path = root + '/' + created.body.id + '/decision';
  const act = (id: string, action: string, extra: object = {}) =>
    api
      .post(path)
      .set(header, id)
      .send({ action, ...extra });
  await api.post(root).set(header, caretaker.id).send(body).expect(409);
  expect((await api.get(root).set(header, tenantUser.id)).body.cases).toEqual(
    [],
  );
  await act(finance.id, 'PUBLISH').expect(409);
  await act(finance.id, 'VERIFY_BALANCE', {
    heldMinor: 9000,
    evidence: 'Synthetic receipt',
  }).expect(409);
  await act(finance.id, 'VERIFY_BALANCE', {
    heldMinor: 15000,
    evidence: 'Synthetic receipt',
  }).expect(200);
  expect((await api.get(root).set(header, landlord.id).expect(200)).body.cases).toEqual([]);
  await act(finance.id, 'PUBLISH').expect(200);
  const unownedLandlord = await account(['LANDLORD']);
  expect((await api.get(root).set(header, unownedLandlord.id).expect(200)).body.cases).toEqual([]);
  const checkPermissions = authorizationService.getUserPermissionsInTransaction.bind(authorizationService);
  const slowNotification = vi.spyOn(authorizationService, 'getUserPermissionsInTransaction')
    .mockImplementationOnce(async (tx, userId) => {
      await tx.$executeRaw`SELECT pg_sleep(5.25)`;
      return checkPermissions(tx, userId);
    });
  try {
    const response = await api.get(root + '/notifications').set(header, tenantUser.id).expect(200);
    expect(response.body.count).toBe(1);
  } finally {
    slowNotification.mockRestore();
  }
  expect((await api.get(root).set(header, unrelated.id)).body.cases).toEqual(
    [],
  );
  const ownerView = (await api.get(root).set(header, landlord.id)).body
    .cases[0];
  expect(ownerView).toEqual({
    id: created.body.id,
    leaseReference: lease.reference,
    property: property.name,
    status: 'PUBLISHED',
    particulars: body.items.map(({ note, amountMinor }) => ({ note, amountMinor })),
  });
  await act(landlord.id, 'RETURN', { reason: 'Landlord mutation attempt' }).expect(403);
  await api
    .get(root + '/' + created.body.id + '/photo')
    .set(header, landlord.id)
    .expect(404);
  await act(admin.id, 'APPROVE').expect(409);
  const ack = await act(tenantUser.id, 'ACKNOWLEDGE').expect(200);
  expect(Date.parse(ack.body.deadline) - Date.parse(ack.body.deliveredAt)).toBe(
    14 * 86400000,
  );
  expect(
    (await api.get(root + '/notifications').set(header, tenantUser.id)).body
      .count,
  ).toBe(0);
  await act(tenantUser.id, 'DISPUTE', {
    itemIndexes: [0],
    reason: 'Synthetic dispute',
  }).expect(200);
  await act(admin.id, 'APPROVE').expect(409);
  await act(manager.id, 'RESOLVE', {
    uphold: true,
    reason: 'Reviewed synthetic documentation',
  }).expect(200);
  await act(manager.id, 'APPROVE').expect(403);
  await act(caretaker.id, 'APPROVE').expect(403);
  await act(admin.id, 'APPROVE').expect(409);
  const old = new Date(Date.now() - 15 * 86400000);
  await prisma.depositDeductionCase.update({
    where: { id: created.body.id },
    data: { publishedAt: old, deliveredAt: old },
  });
  await act(admin.id, 'APPROVE').expect(200);
  await act(admin.id, 'APPROVE').expect(409);
  expect(await prisma.rentCharge.count()).toBe(chargeCount);
  expect(
    await prisma.auditLog.count({
      where: { entityId: created.body.id, action: 'DEPOSIT_DEDUCTION_APPROVE' },
    }),
  ).toBe(1);

  vi.stubEnv('UAT_MODE', 'true');
  vi.stubEnv('DEPOSIT_POSTING_UAT_ENABLED', 'true');
  vi.stubEnv('DEPOSIT_POSTING_UAT_PROPERTY_IDS', property.id);
  const accounting = root + '/' + created.body.id + '/accounting';
  const move = (id: string, action: string, fields: object = {}) =>
    api.post(accounting).set(header, id).send({ action, ...fields });
  const [poster, custodyChecker] = await Promise.all([
    account(['FINANCE_OFFICER']), account(['FINANCE_OFFICER']),
  ]);
  await api.get(accounting).set(header, landlord.id).expect(403);
  await api.get(accounting).set(header, unrelated.id).expect(404);
  vi.stubEnv('DEPOSIT_POSTING_UAT_PROPERTY_IDS', 'unrelated-property');
  await api.get(accounting).set(header, finance.id).expect(404);
  vi.stubEnv('DEPOSIT_POSTING_UAT_PROPERTY_IDS', property.id);
  vi.stubEnv('VERCEL', '1');
  await api.get(accounting).set(header, finance.id).expect(404);
  vi.stubEnv('VERCEL', '');
  const opening = { openingMinor: 15000, source: 'synthetic-custody-' + lease.id, evidence: 'Synthetic deposit custody reference' };
  await move(finance.id, 'PREPARE_POSITION', { ...opening, openingMinor: 9000 }).expect(409);
  await move(finance.id, 'PREPARE_POSITION', opening).expect(200);
  await move(finance.id, 'VERIFY_POSITION').expect(403);
  await move(custodyChecker.id, 'VERIFY_POSITION').expect(200);
  const before = (await api.get(accounting).set(header, poster.id).expect(200)).body;
  expect(before).toMatchObject({ openingMinor: 15000, remainingMinor: 15000, afterPostingMinor: 5000 });
  await move(finance.id, 'POST', { preview: before.preview }).expect(403);
  await move(poster.id, 'POST', { preview: '0'.repeat(64) }).expect(409);
  const failure = vi.spyOn(auditService, 'logInTransaction').mockRejectedValueOnce(new Error('Synthetic audit failure'));
  try {
    await move(poster.id, 'POST', { preview: before.preview }).expect(500);
  } finally {
    failure.mockRestore();
  }
  expect(await prisma.depositMovement.count({ where: { caseId: created.body.id, kind: 'POST' } })).toBe(0);
  const retries = await Promise.all([
    move(poster.id, 'POST', { preview: before.preview }).expect(200),
    move(poster.id, 'POST', { preview: before.preview }).expect(200),
  ]);
  expect(retries[0].body.movementId).toBe(retries[1].body.movementId);
  const posted = (await api.get(accounting).set(header, finance.id).expect(200)).body;
  expect(posted).toMatchObject({ postedMinor: 10000, reversedMinor: 0, netDeductedMinor: 10000, remainingMinor: 5000 });
  expect((await api.get(accounting).set(header, tenantUser.id).expect(200)).body).toEqual({
    postedMinor: 10000, reversedMinor: 0, netDeductedMinor: 10000,
  });
  const proposed = await move(finance.id, 'PROPOSE_REVERSAL', { reason: 'Synthetic correction evidence' }).expect(200);
  await move(finance.id, 'REVERSE', { proposalId: proposed.body.movementId }).expect(403);
  const correction = await move(admin.id, 'REVERSE', { proposalId: proposed.body.movementId }).expect(200);
  const retry = await move(admin.id, 'REVERSE', { proposalId: proposed.body.movementId }).expect(200);
  expect(retry.body.movementId).toBe(correction.body.movementId);
  const final = (await api.get(accounting).set(header, finance.id).expect(200)).body;
  expect(final).toMatchObject({ postedMinor: 10000, reversedMinor: 10000, netDeductedMinor: 0, damageRecoveryClearingMinor: 0, remainingMinor: 15000 });
  const historical = await api.get(accounting).set(header, finance.id)
    .query({ recordedThrough: posted.movements.find((entry: { kind: string }) => entry.kind === 'POST').recordedAt })
    .expect(200);
  expect(historical.body.remainingMinor).toBe(5000);
  expect(await prisma.rentCharge.count()).toBe(chargeCount);
  for (const action of ['POST', 'REVERSE']) {
    expect(await prisma.auditLog.count({
      where: { entityId: created.body.id, action: 'DEPOSIT_DEDUCTION_' + action },
    })).toBe(1);
  }
}, 40_000);

it('keeps the workflow unavailable outside UAT', async () => {
  vi.stubEnv('VITE_HOSTED_UAT', 'false');
  vi.stubEnv('UAT_MODE', 'false');
  await request(createApp()).get('/v1/api/deposit-deductions').expect(404);
});
