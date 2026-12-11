import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { previewGarbageUnit } from '../src/modules/finance/garbage-fee';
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
  reference,
  start: new Date(start),
  end: end ? new Date(end) : null,
});

it('assigns the handover day to the incoming lease and separates vacancy', () => {
  const result = previewGarbageUnit('2026-11', [
    lease('OUT', '2026-11-01', '2026-11-13'),
    lease('IN', '2026-11-13', '2026-11-27'),
  ]);
  expect(result).toEqual({
    allocations: expect.arrayContaining([
      { leaseReference: 'OUT', days: 12, estimate: '80.00' },
      { leaseReference: 'IN', days: 15, estimate: '100.00' },
    ]),
    tenantEstimate: '180.00',
    vacantDays: 3,
    vacantEstimate: '20.00',
    reviewReason: null,
  });
});

it.each(['2027-02', '2028-02', '2026-11', '2026-12'])(
  'reconciles cents and full vacancy in %s',
  (month) => {
    expect(previewGarbageUnit(month, [])).toMatchObject({
      tenantEstimate: '0.00',
      vacantEstimate: '200.00',
    });
    expect(
      previewGarbageUnit(month, [lease('FULL', month + '-01')]),
    ).toMatchObject({
      tenantEstimate: '200.00',
      vacantEstimate: '0.00',
    });
    const result = previewGarbageUnit(month, [
      lease('PART', month + '-03', month + '-17'),
    ]);
    expect(
      Number(result.tenantEstimate) + Number(result.vacantEstimate),
    ).toBeCloseTo(200, 2);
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

it('authorises property opt-in once and recalculates without creating charges', async () => {
  await authorizationService.seedRolesAndPermissions();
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
  expect(await prisma.rentCharge.count()).toBe(charges);
  expect(
    await prisma.auditLog.count({
      where: { entityId: property.id, action: 'GARBAGE_FEE_PREVIEW_OPTED_IN' },
    }),
  ).toBe(1);
});
