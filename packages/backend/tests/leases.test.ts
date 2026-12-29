import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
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

describe('Lease lifecycle on PostgreSQL', () => {
  it('protects contractual occupancy, history, financial snapshots and scoped reads', async () => {
    const app = createApp();
    const token = randomUUID();
    const requestId = randomUUID();
    const roles = ['ADMIN', 'TENANT', 'LANDLORD', 'PROPERTY_MANAGER'] as const;
    const users = await Promise.all(
      roles.map(async (name) => {
        const role = await prisma.role.upsert({
          where: { name },
          create: { name },
          update: {},
        });
        return prisma.user.create({
          data: {
            email: `${name}-${token}@example.test`,
            supabaseId: randomUUID(),
            userRoles: { create: { roleId: role.id } },
          },
        });
      })
    );
    const [admin, tenantUser, owner, manager] = users;
    const headers = { 'x-test-user': admin!.id, 'x-request-id': requestId };
    const base = '/api/leases';
    const at = (offset: number) =>
      new Date(new Date(nairobiDate()).getTime() + offset * 86400000)
        .toISOString()
        .slice(0, 10);
    const property = await prisma.property.create({
      data: { reference: token, name: 'Lease test' },
    });
    const strangerProperty = await prisma.property.create({
      data: { reference: token + '-other', name: 'Unowned' },
    });
    const landlord = await prisma.landlord.create({
      data: { name: 'Owner', type: 'INDIVIDUAL', userId: owner!.id },
    });
    await prisma.ownershipShare.create({
      data: {
        propertyId: property.id,
        landlordId: landlord.id,
        percentage: 100,
        startDate: new Date(at(-10)),
      },
    });
    const tenant = await prisma.tenant.create({
      data: {
        reference: token,
        firstName: 'Test',
        middleName: 'Sample',
        lastName: 'Tenant',
        phoneNumber: '+254700000000',
        identificationNumber: 'PRIVATE-ID',
        userId: tenantUser!.id,
      },
    });
    const makeUnit = (reference: string, propertyId = property.id) =>
      prisma.unit.create({
        data: {
          propertyId,
          reference,
          unitType: 'ONE_BEDROOM',
          monthlyRent: 20000,
        },
      });
    const [unit, legacy, other, expiring] = await Promise.all([
      makeUnit('A101'),
      makeUnit('Legacy'),
      makeUnit('Other', strangerProperty.id),
      makeUnit('Expiring'),
    ]);
    await prisma.unit.update({
      where: { id: legacy.id },
      data: { status: 'OCCUPIED' },
    });
    const input = {
      tenantId: tenant.id,
      unitId: unit.id,
      leaseType: 'FIXED_TERM',
      startDate: at(0),
      endDate: at(10) as string | null,
      monthlyRent: '12000.75',
      depositAmount: '0',
      rentDueDay: 31,
    };
    const create = (data = input) =>
      request(app).post(base).set(headers).send(data);
    const action = (id: string, name: string, body: object = {}) =>
      request(app).post(`${base}/${id}/${name}`).set(headers).send(body);
    const searched = await request(app).get('/api/tenants').set(headers).query({ search: 'Test Sample Tenant' }).expect(200);
    expect(searched.body.tenants).toEqual(expect.arrayContaining([expect.objectContaining({ id: tenant.id })]));
    const foreignBuilding = await prisma.building.create({
      data: { propertyId: strangerProperty.id, name: 'Foreign building' },
    });
    const inconsistentUnit = await prisma.unit.create({
      data: { propertyId: property.id, buildingId: foreignBuilding.id, reference: 'Bad link', unitType: 'ONE_BEDROOM', monthlyRent: 20000 },
    });
    await create({ ...input, unitId: inconsistentUnit.id }).expect(409);
    expect(await prisma.lease.count({ where: { unitId: inconsistentUnit.id } })).toBe(0);
    const occupancy = async (id = unit.id) =>
      (await prisma.unit.findUniqueOrThrow({ where: { id } })).status;

    try {
      await request(app).get(base).expect(401);
      await request(app).get(base).set('x-test-user', manager!.id).expect(403);
      await create({ ...input, endDate: at(-1) }).expect(400);
      await create({ ...input, monthlyRent: '-1' }).expect(400);
      await create({ ...input, rentDueDay: 32 }).expect(400);

      const [a, b] = await Promise.all([
        create().expect(201),
        create().expect(201),
      ]);
      expect(a.body.status).toBe('DRAFT');
      expect(a.body.reference).toMatch(/^LSE-\d{4}-\d{4,}$/);
      expect(a.body.reference).not.toBe(b.body.reference);
      const edited = await request(app)
        .patch(`${base}/${String(a.body.id)}`)
        .set(headers)
        .send({ notes: 'Updated draft' })
        .expect(200);
      expect(edited.body.notes).toBe('Updated draft');
      expect(edited.body.endDate).toEqual(a.body.endDate);
      expect(edited.body.terms).toEqual(a.body.terms);
      expect(await occupancy()).toBe('AVAILABLE');
      const attempts = await Promise.all([
        action(String(a.body.id), 'activate'),
        action(String(b.body.id), 'activate'),
      ]);
      expect(attempts.map((response) => response.status).sort()).toEqual([
        200, 409,
      ]);
      const activeId = String(
        attempts.find((response) => response.status === 200)!.body.id
      );
      expect(await occupancy()).toBe('OCCUPIED');
      const unavailable = await request(app).get(`${base}/availability`).set(headers)
        .query({ unitId: unit.id, startDate: at(10), endDate: at(11) }).expect(200);
      expect(unavailable.body).toMatchObject({ available: false, reason: expect.stringContaining('overlapping') });
      await action(activeId, 'activate').expect(200);
      await request(app)
        .patch(`${base}/${activeId}`)
        .set(headers)
        .send(input)
        .expect(409);
      await request(app)
        .patch(`/api/tenants/${tenant.id}/status`)
        .set(headers)
        .send({ status: 'ARCHIVED' })
        .expect(409);
      await request(app)
        .patch(`/api/properties/units/${unit.id}/status`)
        .set(headers)
        .send({ status: 'ARCHIVED' })
        .expect(409);
      await prisma.unit.update({
        where: { id: unit.id },
        data: { monthlyRent: 35000 },
      });
      const details = await request(app)
        .get(`${base}/${activeId}`)
        .set(headers)
        .expect(200);
      expect(details.body.monthlyRent).toBe('12000.75');
      expect(details.body.tenant).not.toHaveProperty('identificationNumber');

      const overlap = await create({
        ...input,
        startDate: at(10),
        endDate: at(20),
      }).expect(201);
      await action(String(overlap.body.id), 'activate').expect(409);
      await expect(
        prisma.lease.update({
          where: { id: String(overlap.body.id) },
          data: { status: 'SCHEDULED' },
        })
      ).rejects.toThrow();
      const successor = await action(activeId, 'renew', {
        ...input,
        startDate: at(11),
        endDate: at(20),
      }).expect(201);
      const successorId = String(successor.body.id);
      expect(successor.body.previousLeaseId).toBe(activeId);
      await action(activeId, 'renew', {
        ...input,
        startDate: at(21),
        endDate: at(30),
      }).expect(409);
      await action(successorId, 'activate').expect(200);
      expect(await occupancy()).toBe('OCCUPIED');

      const periodic = await create({
        ...input,
        unitId: other.id,
        leaseType: 'PERIODIC',
        endDate: null,
      }).expect(201);
      await action(String(periodic.body.id), 'activate').expect(200);
      const later = await create({
        ...input,
        unitId: other.id,
        startDate: at(40),
        endDate: at(50),
      }).expect(201);
      await action(String(later.body.id), 'activate').expect(409);
      const landlordList = await request(app)
        .get(base)
        .set('x-test-user', owner!.id)
        .expect(200);
      expect(landlordList.body.total).toBe(2);
      expect(landlordList.body.leases[0]).not.toHaveProperty('tenant');
      await request(app)
        .get(`${base}/${String(periodic.body.id)}`)
        .set('x-test-user', owner!.id)
        .expect(404);
      const own = await request(app)
        .get(`/api/tenants/${tenant.id}/leases`)
        .set('x-test-user', tenantUser!.id)
        .expect(200);
      expect(own.body.total).toBe(3);
      await request(app)
        .get(`${base}/${activeId}/documents`)
        .set('x-test-user', tenantUser!.id)
        .expect(403);

      const doc = await action(activeId, 'documents', {
        documentType: 'SIGNED_AGREEMENT',
        fileName: 'agreement.pdf',
        storageKey: 'private/key',
        contentType: 'application/pdf',
        sizeBytes: 1024,
      }).expect(201);
      expect(doc.body).not.toHaveProperty('storageKey');
      await request(app)
        .delete(`${base}/${activeId}/documents/${String(doc.body.id)}`)
        .set(headers)
        .expect(204);

      await action(activeId, 'terminate', { reason: 'Agreement ended' }).expect(
        200
      );
      expect(await occupancy()).toBe('PENDING_VACATION');
      await request(app)
        .post(`/api/units/${unit.id}/lease-handover`)
        .set(headers)
        .send({ step: 'ready' })
        .expect(409);
      await request(app)
        .post(`/api/units/${unit.id}/lease-handover`)
        .set(headers)
        .send({ step: 'vacated' })
        .expect(200);
      expect(await occupancy()).toBe('PENDING_INSPECTION');
      await request(app)
        .post(`/api/units/${unit.id}/lease-handover`)
        .set(headers)
        .send({ step: 'ready' })
        .expect(200);
      expect(await occupancy()).toBe('RESERVED');
      await action(successorId, 'cancel', { reason: 'Withdrawn' }).expect(200);
      expect(await occupancy()).toBe('AVAILABLE');

      const legacyDraft = await create({ ...input, unitId: legacy.id }).expect(
        201
      );
      await action(String(legacyDraft.body.id), 'activate').expect(409);
      expect(await occupancy(legacy.id)).toBe('OCCUPIED');
      const report = await request(app)
        .get(`${base}/legacy-occupied`)
        .set(headers)
        .expect(200);
      expect(report.body.units).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: legacy.id })])
      );

      const past = await create({
        ...input,
        unitId: expiring.id,
        startDate: at(-10),
        endDate: at(-1),
      }).expect(201);
      await prisma.lease.update({
        where: { id: String(past.body.id) },
        data: { status: 'ACTIVE' },
      });
      await prisma.unit.update({
        where: { id: expiring.id },
        data: { status: 'OCCUPIED' },
      });
      const process = await request(app)
        .post(`${base}/process`)
        .set(headers)
        .expect(200);
      expect(process.body.results).toContainEqual({
        id: past.body.id,
        status: 'EXPIRED',
      });
      expect(await occupancy(expiring.id)).toBe('PENDING_VACATION');
      const again = await request(app)
        .post(`${base}/process`)
        .set(headers)
        .expect(200);
      expect(again.body.results).not.toContainEqual({
        id: past.body.id,
        status: 'EXPIRED',
      });
      const due = await create({ ...input, unitId: expiring.id }).expect(201);
      await prisma.lease.update({
        where: { id: String(due.body.id) },
        data: { status: 'SCHEDULED' },
      });
      const blocked = await request(app)
        .post(`${base}/process`)
        .set(headers)
        .expect(200);
      expect(blocked.body.results).toContainEqual({
        id: due.body.id,
        blocked: expect.stringContaining('handover'),
      });
      await request(app)
        .post(`/api/units/${expiring.id}/lease-handover`)
        .set(headers)
        .send({ step: 'vacated' })
        .expect(200);
      await request(app)
        .post(`/api/units/${expiring.id}/lease-handover`)
        .set(headers)
        .send({ step: 'ready' })
        .expect(200);
      const dueProcessed = await request(app)
        .post(`${base}/process`)
        .set(headers)
        .expect(200);
      expect(dueProcessed.body.results).toContainEqual({
        id: due.body.id,
        status: 'ACTIVE',
      });

      const before = await prisma.lease.count({
        where: { tenantId: tenant.id },
      });
      const audit = vi
        .spyOn(auditService, 'logInTransaction')
        .mockRejectedValueOnce(new Error('Audit unavailable'));
      try {
        await create().expect(500);
      } finally {
        audit.mockRestore();
      }
      expect(await prisma.lease.count({ where: { tenantId: tenant.id } })).toBe(
        before
      );
      const logs = await prisma.auditLog.findMany({ where: { requestId } });
      expect(logs.map((entry) => entry.action)).toEqual(
        expect.arrayContaining([
          'LEASE_ACTIVATED',
          'LEASE_RENEWED',
          'LEASE_TERMINATED',
          'LEASE_HANDOVER_CONFIRMED',
          'LEASE_EXPIRED',
        ])
      );
    } finally {
      await prisma.auditLog.deleteMany({ where: { requestId } });
      await prisma.leaseDocument.deleteMany({
        where: { lease: { tenantId: tenant.id } },
      });
      await prisma.lease.deleteMany({
        where: { tenantId: tenant.id, previousLeaseId: { not: null } },
      });
      await prisma.lease.deleteMany({ where: { tenantId: tenant.id } });
      await prisma.unit.deleteMany({
        where: { propertyId: { in: [property.id, strangerProperty.id] } },
      });
      await prisma.ownershipShare.deleteMany({
        where: { landlordId: landlord.id },
      });
      await prisma.landlord.delete({ where: { id: landlord.id } });
      await prisma.building.delete({ where: { id: foreignBuilding.id } });
      await prisma.property.deleteMany({
        where: { id: { in: [property.id, strangerProperty.id] } },
      });
      await prisma.tenant.delete({ where: { id: tenant.id } });
      await prisma.user.deleteMany({
        where: { id: { in: users.map((user) => user.id) } },
      });
    }
  }, 40000);
});
