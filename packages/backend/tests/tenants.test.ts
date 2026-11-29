import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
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

describe('Tenant management with PostgreSQL', () => {
  it('enforces tenant lifecycle, privacy, scoped access and transaction rollback', async () => {
    const run = randomUUID();
    const app = createApp();
    const base = '/api/tenants';
    const auditKey = randomUUID();
    const users = await Promise.all(
      ['admin', 'linked', 'outsider'].map((name) =>
        prisma.user.create({
          data: {
            email: `${name}-${run}@example.test`,
            supabaseId: randomUUID(),
            status: 'ACTIVE',
          },
        })
      )
    );
    const [admin, linked, outsider] = users;
    const role = await prisma.role.upsert({
      where: { name: 'ADMIN' },
      update: {},
      create: { name: 'ADMIN' },
    });
    const manager = await prisma.role.upsert({
      where: { name: 'PROPERTY_MANAGER' },
      update: {},
      create: { name: 'PROPERTY_MANAGER' },
    });
    await prisma.userRole.createMany({
      data: [
        { userId: admin!.id, roleId: role.id },
        { userId: outsider!.id, roleId: manager.id },
      ],
    });
    const adminHeader = { 'x-test-user': admin!.id, 'x-request-id': auditKey };
    const prefix = `07${parseInt(run.slice(0, 6), 16).toString().slice(0, 6).padStart(6, '0')}`;
    const details = {
      firstName: run,
      lastName: 'Tenant',
      phoneNumber: `${prefix}01`,
      identificationType: 'PASSPORT',
      identificationCountry: 'KE',
      identificationNumber: run,
    };

    try {
      await request(app).get(base).expect(401);
      await request(app).get(base).set('x-test-user', outsider!.id).expect(403);
      await request(app)
        .post(base)
        .set(adminHeader)
        .send({ ...details, phoneNumber: 'invalid' })
        .expect(400);
      await request(app)
        .post(base)
        .set(adminHeader)
        .send({ ...details, email: 'invalid' })
        .expect(400);
      await request(app)
        .post(base)
        .set(adminHeader)
        .send({ ...details, identificationCountry: null })
        .expect(400);

      const [a, b] = await Promise.all([
        request(app)
          .post(base)
          .set(adminHeader)
          .send({ ...details, userId: linked!.id })
          .expect(201),
        request(app)
          .post(base)
          .set(adminHeader)
          .send({
            ...details,
            identificationCountry: 'UG',
            phoneNumber: `${prefix}02`,
          })
          .expect(201),
      ]);
      const id = String(a.body.id);
      expect(a.body).toMatchObject({
        userId: null,
        phoneNumber: `+254${details.phoneNumber.slice(1)}`,
      });
      expect(a.body.reference).toMatch(/^TEN-\d{4}-\d{4,}$/);
      expect(a.body.reference).not.toBe(b.body.reference);
      await request(app)
        .post(base)
        .set(adminHeader)
        .send({ ...details, phoneNumber: `${prefix}03` })
        .expect(409);
      const directory = await request(app)
        .get(base)
        .query({ search: run, limit: 1, sort: 'name' })
        .set(adminHeader)
        .expect(200);
      expect(directory.body).toMatchObject({ total: 2, limit: 1 });
      expect(directory.body.tenants[0]).not.toHaveProperty(
        'identificationNumber'
      );
      await request(app)
        .patch(`${base}/${id}`)
        .set(adminHeader)
        .send({ occupation: 'Surveyor' })
        .expect(200);
      await request(app)
        .patch(`${base}/${id}/status`)
        .set(adminHeader)
        .send({ status: 'INACTIVE' })
        .expect(200);

      await request(app)
        .post(`${base}/${id}/link-account`)
        .set('x-test-user', outsider!.id)
        .send({ userId: linked!.id })
        .expect(403);
      await request(app)
        .post(`${base}/${id}/link-account`)
        .set(adminHeader)
        .send({ userId: linked!.id })
        .expect(200);
      await request(app)
        .post(`${base}/${String(b.body.id)}/link-account`)
        .set(adminHeader)
        .send({ userId: linked!.id })
        .expect(409);
      const portal = await request(app)
        .get(`${base}/me`)
        .set('x-test-user', linked!.id)
        .expect(200);
      expect(portal.body).toMatchObject({ reference: a.body.reference });
      expect(portal.body).not.toHaveProperty('identificationNumber');
      await request(app)
        .get(`${base}/${id}`)
        .set('x-test-user', linked!.id)
        .expect(403);
      await request(app)
        .delete(`${base}/${id}/link-account`)
        .set(adminHeader)
        .expect(200);
      await request(app)
        .get(`${base}/me`)
        .set('x-test-user', linked!.id)
        .expect(404);

      await request(app)
        .get(`${base}/${id}/documents`)
        .set('x-test-user', outsider!.id)
        .expect(403);
      const document = await request(app)
        .post(`${base}/${id}/documents`)
        .set(adminHeader)
        .send({
          documentType: 'PASSPORT',
          fileName: 'passport.pdf',
          storageKey: 'private/sensitive-key',
          contentType: 'application/pdf',
          sizeBytes: 1200,
        })
        .expect(201);
      expect(document.body).not.toHaveProperty('storageKey');
      const detail = await request(app)
        .get(`${base}/${id}`)
        .set(adminHeader)
        .expect(200);
      expect(detail.body.documents).toHaveLength(1);
      expect(detail.body.documents[0]).not.toHaveProperty('storageKey');
      await request(app)
        .delete(`${base}/${id}/documents/${String(document.body.id)}`)
        .set(adminHeader)
        .expect(204);
      const history = await request(app)
        .get(`${base}/${id}/audit`)
        .set(adminHeader)
        .expect(200);
      expect(
        history.body.events.map((event: { action: string }) => event.action)
      ).toContain('TENANT_ACCOUNT_UNLINKED');
      const logs = await prisma.auditLog.findMany({
        where: { requestId: auditKey },
      });
      const snapshots = JSON.stringify(
        logs.map(({ newValues, oldValues }) => [newValues, oldValues])
      );
      expect(snapshots).not.toContain(run);
      expect(snapshots).not.toContain('private/sensitive-key');

      const spy = vi
        .spyOn(auditService, 'logInTransaction')
        .mockRejectedValueOnce(new Error('Simulated audit failure'));
      try {
        await request(app)
          .post(base)
          .set(adminHeader)
          .send({
            ...details,
            identificationNumber: `${run}-rollback`,
            phoneNumber: `${prefix}04`,
          })
          .expect(500);
      } finally {
        spy.mockRestore();
      }
      expect(
        await prisma.tenant.count({
          where: { identificationNumber: `${run}-rollback` },
        })
      ).toBe(0);
    } finally {
      await prisma.auditLog.deleteMany({ where: { requestId: auditKey } });
      await prisma.tenantDocument.deleteMany({
        where: { tenant: { firstName: run } },
      });
      await prisma.tenant.deleteMany({ where: { firstName: run } });
      await prisma.user.deleteMany({
        where: { id: { in: users.map((user) => user.id) } },
      });
    }
  });
});
