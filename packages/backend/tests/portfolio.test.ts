import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { csvCell } from '../src/modules/portfolio/portfolio-export';
import {
  exportLimit,
  report,
} from '../src/modules/portfolio/portfolio-service';
import { query } from '../src/modules/portfolio/portfolio-validation';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

describe('Portfolio reporting', () => {
  it.each(['=SUM(A1)', ' +1', '@lookup', '-1+2', '\tvalue', '\rvalue'])(
    'escapes spreadsheet cell %j',
    (value) => {
      expect(csvCell(value)).toBe('"' + "'" + value + '"');
    }
  );

  it('bounds the export row set while retaining the real filtered count', async () => {
    const key = 'export-' + randomUUID();
    await prisma.property.createMany({
      data: Array.from({ length: exportLimit + 1 }, (_, index) => ({
        reference: `${key}-${index}`,
        name: key,
      })),
    });
    try {
      const start = performance.now();
      const result = await report(
        'properties',
        {},
        query.parse({ search: key, page: 2, limit: 1 }),
        true
      );
      expect(result.total).toBe(exportLimit + 1);
      expect(result.rows).toHaveLength(exportLimit);
      console.info(
        `Portfolio bounded export query, ${result.total} matching synthetic properties: ${Math.round(performance.now() - start)} ms`
      );
    } finally {
      await prisma.property.deleteMany({ where: { name: key } });
    }
  }, 20000);

  it('calculates live metrics and isolates dashboards, filters, totals and exports by role', async () => {
    const app = createApp();
    const key = randomUUID();
    const requestId = randomUUID();
    const at = (days: number) =>
      new Date(new Date(nairobiDate()).getTime() + days * 86400000);
    const roles = [
      'ADMIN',
      'LANDLORD',
      'LANDLORD',
      'TENANT',
      'PROPERTY_MANAGER',
    ] as const;
    const users = [];
    for (const [i, name] of roles.entries()) {
      const role = await prisma.role.upsert({
        where: { name },
        create: { name },
        update: {},
      });
      users.push(
        await prisma.user.create({
          data: {
            supabaseId: randomUUID(),
            email: `${i}-${key}@example.test`,
            userRoles: { create: { roleId: role.id } },
          },
        })
      );
    }
    const [admin, landlord, other, portal, manager] = users;
    const get = (path: string, userId = admin!.id) =>
      request(app)
        .get(`/api${path}`)
        .set({ 'x-test-user': userId, 'x-request-id': requestId });
    const [property, outside, empty] = await Promise.all(
      ['=Example', 'Outside', 'Empty'].map((name, i) =>
        prisma.property.create({
          data: { name, status: 'ACTIVE', reference: `${key}-${i}` },
        })
      )
    );
    const owners = await Promise.all(
      [landlord!, other!].map((user, i) =>
        prisma.landlord.create({
          data: {
            name: `Owner ${i}-${key}`,
            type: 'INDIVIDUAL',
            userId: user.id,
          },
        })
      )
    );
    await prisma.ownershipShare.createMany({
      data: [
        {
          propertyId: property!.id,
          landlordId: owners[0]!.id,
          percentage: 60,
          startDate: at(-10),
        },
        {
          propertyId: property!.id,
          landlordId: owners[1]!.id,
          percentage: 20,
          startDate: at(-10),
        },
        {
          propertyId: property!.id,
          landlordId: owners[1]!.id,
          percentage: 20,
          startDate: at(10),
        },
        {
          propertyId: outside!.id,
          landlordId: owners[0]!.id,
          percentage: 100,
          startDate: at(-30),
          endDate: at(-1),
        },
      ],
    });
    const tenant = await prisma.tenant.create({
      data: {
        reference: key,
        firstName: 'Test',
        lastName: 'Tenant',
        phoneNumber: '+254700000000',
        identificationNumber: 'REDACT-ME',
        userId: portal!.id,
      },
    });
    const [occupied, physical, available, inactive, archived, outsideUnit] =
      await Promise.all(
        (
          [
            'OCCUPIED',
            'PENDING_VACATION',
            'AVAILABLE',
            'INACTIVE',
            'ARCHIVED',
            'OCCUPIED',
          ] as const
        ).map((status, i) =>
          prisma.unit.create({
            data: {
              propertyId: i === 5 ? outside!.id : property!.id,
              reference: `Unit-${i}`,
              unitType: 'ONE_BEDROOM',
              monthlyRent: i === 2 ? '8000.05' : '30000',
              status,
            },
          })
        )
      );
    const leases = await Promise.all(
      [
        {
          unitId: occupied!.id,
          reference: key + '-current',
          endDate: at(7),
          monthlyRent: '10000.05',
        },
        {
          unitId: outsideUnit!.id,
          reference: key + '-outside',
          endDate: null,
          monthlyRent: '20000.05',
        },
      ].map((data) =>
        prisma.lease.create({
          data: {
            ...data,
            tenantId: tenant.id,
            startDate: at(-7),
            status: 'ACTIVE',
            leaseType: data.endDate ? 'FIXED_TERM' : 'PERIODIC',
            rentDueDay: 31,
            depositAmount: '0.00',
          },
        })
      )
    );
    await prisma.lease.create({
      data: {
        tenantId: tenant.id,
        unitId: occupied!.id,
        reference: key + '-historical',
        startDate: at(-60),
        endDate: at(-8),
        status: 'TERMINATED',
        leaseType: 'FIXED_TERM',
        rentDueDay: 1,
        monthlyRent: '9999',
        depositAmount: '0',
      },
    });

    try {
      await request(app).get('/api/dashboard/summary').expect(401);
      const main = await get('/dashboard/summary')
        .query({ propertyId: property!.id })
        .expect(200);
      expect(main.body.metrics).toMatchObject({
        units: 4,
        operational: 3,
        contractual: 1,
        physical: 2,
        available: 1,
        inactive: 1,
        occupancy_rate: 33.3,
        contractual_rent: '10000.05',
        available_asking_rent: '8000.05',
      });
      expect(main.body.expiryBuckets).toEqual({
        days_0_7: 1,
        days_8_30: 0,
        days_31_60: 0,
        days_61_90: 0,
      });
      const zero = await get('/dashboard/summary')
        .query({ propertyId: empty!.id })
        .expect(200);
      expect(zero.body.metrics).toMatchObject({
        units: 0,
        occupancy_rate: null,
        availability_rate: null,
      });
      const vacancies = await get('/portfolio/vacancies')
        .query({ propertyId: property!.id })
        .expect(200);
      expect(vacancies.body.rows).toEqual([
        expect.objectContaining({ id: available!.id }),
      ]);
      const projections = await get('/portfolio/ownership-projections')
        .query({ propertyId: property!.id })
        .expect(200);
      expect(projections.body.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            landlord_id: owners[0]!.id,
            percentage: '60.00',
            projected_share: '6000.03',
          }),
          expect.objectContaining({
            landlord: null,
            projected_share: '2000.01',
          }),
        ])
      );
      const expiry = await get('/portfolio/lease-expiries')
        .query({ window: 7 })
        .expect(200);
      expect(expiry.body.rows).toEqual([
        expect.objectContaining({ id: leases[0]!.id, days_until_expiry: 7 }),
      ]);

      const own = await get('/me/portfolio', landlord!.id).expect(200);
      expect(own.body.metrics).toMatchObject({
        properties: 1,
        projected_share: '6000.03',
      });
      expect(own.body.ownership.rows).toEqual([
        expect.objectContaining({ landlord_id: owners[0]!.id }),
      ]);
      expect(own.body.metrics).not.toHaveProperty('tenants');
      const filters = await get('/portfolio/options', landlord!.id).expect(200);
      expect(filters.body.properties).toEqual([
        { id: property!.id, name: '=Example' },
      ]);
      expect(filters.body.landlords).toEqual([]);
      await get('/portfolio/properties', landlord!.id)
        .query({ landlordId: owners[1]!.id })
        .expect(403);
      const guessed = await get('/portfolio/properties', landlord!.id)
        .query({ propertyId: outside!.id })
        .expect(200);
      expect(guessed.body).toMatchObject({ rows: [], total: 0 });
      const detail = (id: string, actor: string) => get('/properties/' + id, actor);
      const ownDetail = await detail(property!.id, landlord!.id).expect(200);
      expect(ownDetail.body.id).toBe(property!.id);
      await detail(outside!.id, admin!.id).expect(200);
      await detail(outside!.id, manager!.id).expect(200);
      const unownedDetail = await detail(empty!.id, landlord!.id).expect(404);
      expect(unownedDetail.body.error).toMatchObject({ code: 'NOT_FOUND' });
      await detail(randomUUID(), landlord!.id).expect(404);
      await detail(outside!.id, landlord!.id).expect(404);
      await detail(outside!.id, other!.id).expect(404);
      await get('/portfolio/data-quality', landlord!.id).expect(403);
      await get('/portfolio/exports/tenants', landlord!.id).expect(403);
      await get('/portfolio/properties', manager!.id).expect(403);
      expect(
        (await get('/dashboard/summary', manager!.id).expect(200)).body
      ).toEqual({ role: 'PROPERTY_MANAGER', assignmentConfigured: false });
      const tenantData = await get('/me/tenancies', portal!.id).expect(200);
      expect(tenantData.body.total).toBe(2);
      expect(JSON.stringify(tenantData.body)).not.toContain('REDACT-ME');
      await get('/me/tenancies', landlord!.id).expect(403);

      const report = await get('/portfolio/data-quality')
        .query({ propertyId: property!.id, search: 'OWNERSHIP_UNDERALLOCATED' })
        .expect(200);
      expect(report.body.rows).toEqual([
        expect.objectContaining({
          id: property!.id,
          issue: 'OWNERSHIP_UNDERALLOCATED',
        }),
      ]);
      const file = await get(
        '/portfolio/exports/properties',
        landlord!.id
      ).expect(200);
      expect(file.headers['content-type']).toContain('text/csv');
      expect(file.text).toContain("'=Example");
      expect(file.text).not.toContain('Outside');
      expect(file.text).not.toContain('REDACT-ME');
      expect(
        await prisma.auditLog.count({
          where: { requestId, action: 'PORTFOLIO_EXPORTED' },
        })
      ).toBe(1);
      expect(
        await prisma.auditLog.count({
          where: { requestId, action: 'PORTFOLIO_DATA_QUALITY_VIEWED' },
        })
      ).toBe(1);
      await get('/portfolio/units').query({ limit: 101 }).expect(400);
      const next = await get('/portfolio/units')
        .query({ propertyId: property!.id, page: 2, limit: 1 })
        .expect(200);
      expect(next.body).toMatchObject({
        page: 2,
        limit: 1,
        total: 5,
        rows: [expect.objectContaining({ id: physical!.id })],
      });
    } finally {
      await prisma.auditLog.deleteMany({ where: { requestId } });
      await prisma.lease.deleteMany({ where: { tenantId: tenant.id } });
      await prisma.unit.deleteMany({
        where: {
          id: {
            in: [
              occupied!,
              physical!,
              available!,
              inactive!,
              archived!,
              outsideUnit!,
            ].map((unit) => unit.id),
          },
        },
      });
      await prisma.ownershipShare.deleteMany({
        where: { landlordId: { in: owners.map((owner) => owner.id) } },
      });
      await prisma.landlord.deleteMany({
        where: { id: { in: owners.map((owner) => owner.id) } },
      });
      await prisma.property.deleteMany({
        where: { id: { in: [property!.id, outside!.id, empty!.id] } },
      });
      await prisma.tenant.delete({ where: { id: tenant.id } });
      await prisma.user.deleteMany({
        where: { id: { in: users.map((user) => user.id) } },
      });
    }
  }, 40000);
});

it('edits reference-only power numbers and shows only current unit meters to the linked tenant', async () => {
  await authorizationService.seedRolesAndPermissions();
  const key = randomUUID();
  const role = async (name: string) => {
    const record = await prisma.role.findUniqueOrThrow({ where: { name } });
    return prisma.user.create({ data: {
      email: `${name}-${randomUUID()}@example.test`,
      supabaseId: randomUUID(),
      status: 'ACTIVE',
      userRoles: { create: { roleId: record.id } },
    } });
  };
  const [admin, tenant, otherTenant] = await Promise.all([role('ADMIN'), role('TENANT'), role('TENANT')]);
  const property = await prisma.property.create({ data: { reference: key, name: 'Utility summary fixture' } });
  const app = request(createApp());
  const create = () => app.post(`/api/properties/${property.id}/units`).set('x-test-user', admin.id);
  const requestBody = { reference: 'Utility unit', unitType: 'BEDSITTER', monthlyRent: 1000 };
  await create().send({ ...requestBody, powerMeterNumber: 123 }).expect(400);
  const { body: unit } = await create().send({ ...requestBody, powerMeterNumber: ' 000-137 ' }).expect(201);
  expect(unit.powerMeterNumber).toBe('000-137');
  const patchUnit = () => app.patch('/api/properties/units/' + unit.id).set('x-test-user', admin.id);
  await patchUnit().send({ powerMeterNumber: 'x'.repeat(81) }).expect(400);
  expect((await patchUnit().send({ powerMeterNumber: ' 000-138 ' }).expect(200)).body.powerMeterNumber).toBe('000-138');
  expect((await patchUnit().send({ name: 'Renamed utility unit' }).expect(200)).body.powerMeterNumber).toBe('000-138');
  const at = (days: number) => new Date(new Date(nairobiDate()).getTime() + days * 86400000);
  const [oldMeter, activeMeter] = await Promise.all([
    prisma.waterMeter.create({ data: {
      unitId: unit.id, serial: `OLD-${key}`, openingLitres: 0, assignedOn: at(-14),
      closingLitres: 100, retiredOn: at(-7),
    } }),
    prisma.waterMeter.create({ data: {
      unitId: unit.id, serial: `ACTIVE-${key}`, openingLitres: 0, assignedOn: at(-7),
    } }),
  ]);
  const profile = await prisma.tenant.create({ data: {
    userId: tenant.id, reference: key, firstName: 'Synthetic', lastName: 'Tenant', phoneNumber: '+254700000123',
  } });
  const lease = await prisma.lease.create({ data: {
    tenantId: profile.id, unitId: unit.id, reference: key, status: 'ACTIVE', leaseType: 'PERIODIC',
    startDate: at(-4), monthlyRent: '1000', rentDueDay: 1, depositAmount: '0',
  } });
  const tenancies = (actor: string) => app.get('/api/me/tenancies').set('x-test-user', actor);
  const own = (await tenancies(tenant.id).expect(200)).body;
  expect(own.tenancies).toMatchObject([{ id: lease.id, unit: {
    powerMeterNumber: '000-138', waterMeterNumber: activeMeter.serial,
  } }]);
  expect(own.tenancies[0].unit).not.toHaveProperty('waterMeters');
  expect(JSON.stringify(own)).not.toContain(oldMeter.serial);
  expect((await tenancies(otherTenant.id).expect(200)).body.tenancies).toEqual([]);
  expect((await patchUnit().send({ powerMeterNumber: '' }).expect(200)).body.powerMeterNumber).toBeNull();
  expect((await tenancies(tenant.id).expect(200)).body.tenancies[0].unit.powerMeterNumber).toBeNull();
  const changes = await prisma.auditLog.findMany({ where: { entity: 'Unit', action: 'UNIT_UPDATED', entityId: unit.id } });
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({
      oldValues: expect.objectContaining({ powerMeterNumber: '000-137' }),
      newValues: expect.objectContaining({ powerMeterNumber: '000-138' }),
    }),
  ]));
}, 30000);
