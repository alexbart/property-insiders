import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { garbageFeeUnits, previewGarbageUnit } from '../src/modules/finance/garbage-fee';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const lease = (reference: string, start: string, end?: string) => ({
  tenantId: reference,
  reference,
  start: new Date(start),
  end: end ? new Date(end) : null,
});

it.each([
  ['same-day handover', '2026-11-15', 1],
  ['move after a gap', '2026-11-18', 1],
  ['concurrent rentals', '2026-11-14', 2],
] as const)('counts fees for %s independently of preview order', (_, move, expected) => {
  const common = { tenantId: 'tenant', moveInDate: null, actualEndDate: null };
  const a = { ...common, unitId: 'Z', startDate: new Date('2026-11-01'), endDate: new Date('2026-11-15') };
  const b = { ...common, unitId: 'B', startDate: new Date(move), endDate: null };
  const c = { ...common, unitId: 'C', startDate: new Date('2026-11-20'), endDate: null };
  for (const leases of [[a, b], [b, a]]) {
    const units = garbageFeeUnits('2026-11', leases).get('tenant')!;
    expect(units.size).toBe(expected);
    expect(units.has('Z')).toBe(true);
    expect(garbageFeeUnits('2026-11', [...leases, c]).get('tenant')!.size).toBe(2);
    expect(garbageFeeUnits('2026-12', leases).get('tenant')).toEqual(new Set(['B']));
  }
});

it('distinguishes a continuous renewal from a handover to another unit', () => {
  const common = { tenantId: 'T', moveInDate: null, actualEndDate: null };
  const billed = garbageFeeUnits('2026-11', [
    { ...common, unitId: 'A', startDate: new Date('2026-11-01'), endDate: new Date('2026-11-15') },
    { ...common, unitId: 'B', startDate: new Date('2026-11-15'), endDate: new Date('2026-11-15') },
    { ...common, unitId: 'A', startDate: new Date('2026-11-16'), endDate: null },
  ]);
  expect(billed.get('T')).toEqual(new Set(['A', 'B']));
});

it('charges nothing for a fully vacant unit', () => {
  expect(previewGarbageUnit('2026-11', [])).toMatchObject({
    vacantDays: 30, allocations: [], tenantEstimate: '0.00', vacantEstimate: '0.00',
  });
});

it('charges a mid-month move-in in full', () => {
  expect(previewGarbageUnit('2026-11', [lease('A', '2026-11-15')])).toMatchObject({
    vacantDays: 14, tenantEstimate: '200.00', vacantEstimate: '0.00',
  });
});

it('counts a tenant once across same-unit renewals, then resets next month', () => {
  const renewal = { ...lease('B', '2026-11-11', '2026-11-20'), tenantId: 'A' };
  const transfer = { ...lease('C', '2026-11-21'), tenantId: 'A' };
  expect(previewGarbageUnit('2026-11', [
    lease('A', '2026-11-01', '2026-11-10'), renewal,
  ])).toMatchObject({
    tenantEstimate: '200.00',
    allocations: [{ estimate: '200.00' }, { estimate: '0.00' }],
  });
  expect(previewGarbageUnit('2026-12', [transfer]).tenantEstimate).toBe('200.00');
});

it('charges both tenants at turnover and assigns the handover day to the incoming tenant', () => {
  const result = previewGarbageUnit('2026-11', [
    lease('OUT', '2026-11-01', '2026-11-13'),
    lease('IN', '2026-11-13', '2026-11-27'),
  ]);
  expect(result).toEqual({
    allocations: expect.arrayContaining([
      { leaseReference: 'OUT', days: 12, estimate: '200.00', startDate: '2026-11-01', endDate: '2026-11-12' },
      { leaseReference: 'IN', days: 15, estimate: '200.00', startDate: '2026-11-13', endDate: '2026-11-27' },
    ]),
    tenantEstimate: '400.00',
    vacantDays: 3,
    vacantEstimate: '0.00',
    reviewReason: null,
  });
});

it.each(['2027-02', '2028-02', '2026-11', '2026-12'])(
  'charges the full fee even for one occupied day in %s',
  (month) => {
    expect(previewGarbageUnit(month, [])).toMatchObject({
      tenantEstimate: '0.00',
      vacantEstimate: '0.00',
    });
    expect(
      previewGarbageUnit(month, [lease('FULL', month + '-01')]),
    ).toMatchObject({
      tenantEstimate: '200.00',
      vacantEstimate: '0.00',
    });
    const result = previewGarbageUnit(month, [
      lease('PART', month + '-03', month + '-03'),
    ]);
    expect(result).toMatchObject({ tenantEstimate: '200.00', vacantEstimate: '0.00' });
  },
);

it('holds genuine overlaps and incomplete dates for staff review', () => {
  expect(
    previewGarbageUnit('2026-11', [
      lease('OUT', '2026-11-01', '2026-11-15'),
      lease('IN', '2026-11-13'),
    ]),
  ).toMatchObject({
    tenantEstimate: null,
    reviewReason: 'Overlapping lease dates',
  });
  expect(
    previewGarbageUnit('2026-11', [
      { ...lease('INVALID', '2026-11-01'), invalid: true },
    ]),
  ).toMatchObject({
    tenantEstimate: null,
    reviewReason: 'Incomplete or inconsistent lease dates',
  });
});

async function user(role: string) {
    const id = randomUUID();
    const assigned = await prisma.role.findUniqueOrThrow({
      where: { name: role },
    });
    return prisma.user.create({
      data: {
        id,
        supabaseId: id,
        email: id + '@example.test',
        fullName: 'Garbage UAT',
        status: 'ACTIVE',
        userRoles: { create: { roleId: assigned.id } },
      },
    });
}

it.each([false, true])('bills both tenants on first-day turnover with a transfer (cross-property: %s)', async (crossProperty) => {
  await authorizationService.seedRolesAndPermissions();
  const admin = await user('ADMIN');
  const month = '2020-11';
  const first = new Date(month + '-01');
  const property = () => prisma.property.create({ data: {
    name: 'Handover', reference: randomUUID(), classification: 'RESIDENTIAL',
    garbageFeeOptIn: { create: { startMonth: month } },
  } });
  const origin = await property();
  const destination = crossProperty ? await property() : origin;
  const unit = (propertyId: string) => prisma.unit.create({ data: {
    propertyId, reference: randomUUID(), unitType: 'BEDSITTER', monthlyRent: 1000,
  } });
  const a = await unit(origin.id);
  const b = await unit(destination.id);
  const tenant = (firstName: string, phoneNumber: string) => prisma.tenant.create({ data: {
    reference: randomUUID(), firstName, lastName: 'Transfer', phoneNumber,
  } });
  const moving = await tenant('Moving', '+254700000125');
  const incoming = await tenant('Incoming', '+254700000126');
  const terms = { leaseType: 'PERIODIC' as const, monthlyRent: 1000, depositAmount: 0, rentDueDay: 1 };
  const replacement = randomUUID();
  const transfer = randomUUID();
  await prisma.lease.createMany({ data: [
    { ...terms, reference: randomUUID(), tenantId: moving.id, unitId: a.id,
      status: 'TERMINATED', startDate: new Date('2020-10-01'), actualEndDate: first },
    { ...terms, reference: replacement, tenantId: incoming.id, unitId: a.id,
      status: 'ACTIVE', startDate: first },
    { ...terms, reference: transfer, tenantId: moving.id, unitId: b.id,
      status: 'ACTIVE', startDate: first },
  ] });
  const api = request(createApp());
  const preview = async (propertyId: string) => (await api.get('/v1/api/finance/garbage-fee/preview')
    .query({ propertyId, month }).set('x-test-user', admin.id).expect(200)).body;
  const before = await prisma.rentCharge.count();
  const destinationPreview = await preview(destination.id);
  const originPreview = await preview(origin.id);
  for (const [result, unitId, leaseReference] of [
    [destinationPreview, b.id, transfer], [originPreview, a.id, replacement],
  ]) {
    expect(result.rows).toContainEqual(expect.objectContaining({
      unitId, tenantEstimate: '200.00', reviewReason: null,
      allocations: [expect.objectContaining({ leaseReference, days: 30, estimate: '200.00' })],
    }));
  }
  expect((await preview(destination.id)).fingerprint).toBe(destinationPreview.fingerprint);
  expect(await prisma.rentCharge.count()).toBe(before);
});

it('authorises property opt-in once and recalculates without creating charges', async () => {
  await authorizationService.seedRolesAndPermissions();
  const [admin, tenantUser] = await Promise.all([
    user('ADMIN'),
    user('TENANT'),
  ]);
  const [property, other, commercial] = await Promise.all([
    prisma.property.create({
      data: { name: 'Garbage UAT Residential', reference: randomUUID() },
    }),
    prisma.property.create({
      data: { name: 'Garbage UAT Other', reference: randomUUID() },
    }),
    prisma.property.create({
      data: {
        name: 'Garbage UAT Commercial',
        reference: randomUUID(),
        classification: 'COMMERCIAL',
      },
    }),
  ]);
  const month = nairobiDate().slice(0, 7);
  const sample = { propertyId: property.id, month };
  const [unit, unrelated] = await Promise.all(
    [property, other].map((p) =>
      prisma.unit.create({
        data: {
          propertyId: p.id,
          reference: randomUUID(),
          unitType: 'BEDSITTER',
          monthlyRent: 1000,
        },
      }),
    ),
  );
  const tenant = await prisma.tenant.create({
    data: {
      reference: randomUUID(),
      firstName: 'Garbage',
      lastName: 'UAT',
      phoneNumber: '+254700000123',
      userId: tenantUser.id,
    },
  });
  await prisma.lease.create({
    data: {
      reference: randomUUID(),
      tenantId: tenant.id,
      unitId: unit.id,
      status: 'ACTIVE',
      leaseType: 'PERIODIC',
      startDate: new Date(month + '-01'),
      monthlyRent: 1000,
      depositAmount: 0,
      rentDueDay: 1,
    },
  });
  const api = request(createApp());
  const path = '/v1/api/finance/garbage-fee';
  await api
    .get(path + '/preview')
    .query(sample)
    .expect(401);
  await api
    .get(path + '/preview')
    .set('x-test-user', tenantUser.id)
    .query(sample)
    .expect(403);
  await api
    .get(path + '/preview')
    .set('x-test-user', admin.id)
    .query(sample)
    .expect(400);
  await api
    .put(path + '/opt-in')
    .set('x-test-user', admin.id)
    .send({ ...sample, propertyId: commercial.id })
    .expect(404);

  const charges = await prisma.rentCharge.count();
  await api
    .put(path + '/opt-in')
    .set('x-test-user', admin.id)
    .send(sample)
    .expect(200);
  await api
    .put(path + '/opt-in')
    .set('x-test-user', admin.id)
    .send(sample)
    .expect(200);
  for (const _ of [1, 2]) {
    const response = await api
      .get(path + '/preview')
      .set('x-test-user', admin.id)
      .query(sample)
      .expect(200)
      .expect('Cache-Control', 'private, no-store');
    expect(response.body.rows).toHaveLength(1);
    expect(response.body.rows[0]).toMatchObject({
      unitId: unit.id,
      tenantEstimate: '200.00',
      vacantDays: 0,
    });
    expect(response.body.rows[0].unitId).not.toBe(unrelated.id);
  }
  const incoming = await prisma.tenant.create({ data: {
    reference: randomUUID(), firstName: 'Incoming', lastName: 'Tenant', phoneNumber: '+254700000124',
  } });
  await prisma.lease.updateMany({
    where: { unitId: unit.id },
    data: { status: 'TERMINATED', actualEndDate: new Date(month + '-10') },
  });
  const terms = {
    unitId: unit.id, leaseType: 'PERIODIC' as const, monthlyRent: 1000,
    depositAmount: 0, rentDueDay: 1,
  };
  await prisma.lease.createMany({ data: [
    { ...terms, reference: randomUUID(), tenantId: tenant.id, status: 'TERMINATED',
      startDate: new Date(month + '-11'), actualEndDate: new Date(month + '-20') },
    { ...terms, reference: randomUUID(), tenantId: incoming.id, status: 'ACTIVE',
      startDate: new Date(month + '-21') },
  ] });
  const turnover = await api.get(path + '/preview').set('x-test-user', admin.id).query(sample).expect(200);
  expect(turnover.body.rows).toMatchObject([{
    tenantEstimate: '400.00',
    allocations: [{ estimate: '200.00' }, { estimate: '0.00' }, { estimate: '200.00' }],
  }]);
  expect(await prisma.rentCharge.count()).toBe(charges);
  expect(
    await prisma.auditLog.count({
      where: { entityId: property.id, action: 'GARBAGE_FEE_PREVIEW_OPTED_IN' },
    }),
  ).toBe(1);
});


it('approves only an exact closed UAT proposal once and leaves the ledger untouched', async () => {
  await authorizationService.seedRolesAndPermissions();
  const [preparer, reviewer, tenantUser] = await Promise.all([user('ADMIN'), user('ADMIN'), user('TENANT')]);
  const property = await prisma.property.create({
    data: { name: 'UAT Garbage Approval', reference: randomUUID(), classification: 'RESIDENTIAL' },
  });
  const month = '2020-11';
  const scope = { propertyId: property.id, month };
  await prisma.garbageFeeOptIn.create({ data: { propertyId: property.id, startMonth: month } });
  const makeUnit = () => prisma.unit.create({ data: {
    propertyId: property.id, reference: randomUUID(), unitType: 'BEDSITTER',
    monthlyRent: 1000, createdAt: new Date(month + '-01'),
  } });
  const [occupied, vacant] = await Promise.all([makeUnit(), makeUnit()]);
  const tenant = await prisma.tenant.create({ data: {
    reference: randomUUID(), firstName: 'Garbage', lastName: 'Approval', phoneNumber: '+254700000123',
  } });
  const rental = await prisma.lease.create({ data: {
    reference: randomUUID(), tenantId: tenant.id, unitId: occupied.id, status: 'ACTIVE',
    leaseType: 'PERIODIC', startDate: new Date(month + '-15'), monthlyRent: 1000, depositAmount: 0, rentDueDay: 1,
  } });
  const api = request(createApp());
  const root = '/v1/api/finance/garbage-fee';
  const preview = (id = preparer.id) => api.get(root + '/preview').query(scope).set('x-test-user', id).expect(200);
  const send = (id: string, fingerprint: string, path = '/proposals') =>
    api.post(root + path).set('x-test-user', id).send({ ...scope, fingerprint });
  const before = await prisma.rentCharge.count();
  vi.stubEnv('GARBAGE_FEE_APPROVAL_UAT_ENABLED', 'false');
  const disabled = (await preview()).body;
  expect(disabled.approvalEnabled).toBe(false);
  await send(preparer.id, disabled.fingerprint).expect(403);

  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('VITE_HOSTED_UAT', 'false');
  vi.stubEnv('UAT_MODE', 'true');
  vi.stubEnv('GARBAGE_FEE_APPROVAL_UAT_ENABLED', 'true');
  try {
    const quote = (await preview()).body;
    expect(quote.canPrepare).toBe(true);
    expect(quote.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ unitId: occupied.id, tenantEstimate: '200.00', vacantDays: 14,
        allocations: [expect.objectContaining({ days: 16, startDate: '2020-11-15', endDate: '2020-11-30' })] }),
      expect.objectContaining({ unitId: vacant.id, tenantEstimate: '0.00', vacantEstimate: '0.00', allocations: [] }),
    ]));
    await send(tenantUser.id, quote.fingerprint).expect(403);
    const [first, retry] = await Promise.all([
      send(preparer.id, quote.fingerprint).expect(200),
      send(preparer.id, quote.fingerprint).expect(200),
    ]);
    expect(first.body).toMatchObject({ status: 'PENDING', canApprove: false });
    expect(retry.body.id).toBe(first.body.id);
    await send(preparer.id, quote.fingerprint, '/proposals/approve').expect(403);

    await prisma.lease.update({ where: { id: rental.id }, data: { moveInDate: new Date(month + '-16') } });
    await send(reviewer.id, quote.fingerprint, '/proposals/approve').expect(409);
    const revised = (await preview()).body;
    expect(revised.fingerprint).not.toBe(quote.fingerprint);
    expect(revised.proposal).toBeNull();
    const prepared = (await send(preparer.id, revised.fingerprint).expect(200)).body;
    expect((await preview(reviewer.id)).body.proposal).toMatchObject({ canApprove: true });
    const approvals = await Promise.all([
      send(reviewer.id, revised.fingerprint, '/proposals/approve').expect(200),
      send(reviewer.id, revised.fingerprint, '/proposals/approve').expect(200),
    ]);
    for (const approval of approvals) expect(approval.body).toMatchObject({ id: prepared.id, status: 'APPROVED' });
    expect(await prisma.garbageFeeProposal.count({ where: { ...scope, approvedBy: { not: null } } })).toBe(1);
    const events = await prisma.auditLog.findMany({ where: { entityId: prepared.id }, orderBy: { createdAt: 'asc' } });
    expect(events.map(({ action, userId }) => ({ action, userId }))).toEqual([
      { action: 'GARBAGE_FEE_PROPOSAL_PREPARED', userId: preparer.id },
      { action: 'GARBAGE_FEE_PROPOSAL_APPROVED', userId: reviewer.id },
    ]);
    await send(reviewer.id, revised.fingerprint, '/post').expect(404);

    // Concurrent rentals remain billable across property boundaries.
    const other = await prisma.property.create({ data: {
      id: property.id + 'b', name: 'Transfer', reference: randomUUID(), classification: 'RESIDENTIAL',
    } });
    await prisma.garbageFeeOptIn.create({ data: { propertyId: other.id, startMonth: month } });
    const transferred = await prisma.unit.create({ data: {
      propertyId: other.id, reference: randomUUID(), unitType: 'BEDSITTER', monthlyRent: 1000,
    } });
    await prisma.lease.create({ data: {
      reference: randomUUID(), tenantId: tenant.id, unitId: transferred.id, status: 'ACTIVE',
      leaseType: 'PERIODIC', startDate: new Date(month + '-30'), monthlyRent: 1000,
      depositAmount: 0, rentDueDay: 1,
    } });
    const duplicate = await api.get(root + '/preview').query({ propertyId: other.id, month })
      .set('x-test-user', preparer.id).expect(200);
    expect(duplicate.body).toMatchObject({
      canPrepare: true,
      rows: [{ tenantEstimate: '200.00', allocations: [{ days: 1, estimate: '200.00' }] }],
    });
    expect((await preview()).body.fingerprint).toBe(revised.fingerprint);
    const additional = await makeUnit();
    await prisma.lease.create({ data: {
      reference: randomUUID(), tenantId: tenant.id, unitId: additional.id, status: 'ACTIVE',
      leaseType: 'PERIODIC', startDate: new Date(month + '-17'), monthlyRent: 1000,
      depositAmount: 0, rentDueDay: 1,
    } });
    const concurrent = (await preview()).body;
    expect(concurrent.rows).toEqual(expect.arrayContaining(
      [occupied, additional].map(({ id }) => expect.objectContaining({ unitId: id, tenantEstimate: '200.00' })),
    ));
    expect((await preview()).body.fingerprint).toBe(concurrent.fingerprint);

    await prisma.lease.update({ where: { id: rental.id }, data: {
      status: 'TERMINATED', actualEndDate: new Date(month + '-29'),
    } });
    const moved = await api.get(root + '/preview').query({ propertyId: other.id, month })
      .set('x-test-user', preparer.id).expect(200);
    expect(moved.body).toMatchObject({
      canPrepare: false,
      rows: [{ tenantEstimate: '0.00', reviewReason: null, allocations: [{ estimate: '0.00' }] }],
    });
    expect(moved.body.fingerprint).not.toBe(duplicate.body.fingerprint);
    expect(await prisma.rentCharge.count()).toBe(before);
  } finally {
    vi.unstubAllEnvs();
  }
}, 30000);
