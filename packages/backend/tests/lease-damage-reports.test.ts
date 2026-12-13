import { readPdf } from './pdf-response';
import { PDFDocument } from 'pdf-lib';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import { authorizationService } from '../src/security/authorization-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const user = req.header('x-test-user');
    if (!user) throw new UnauthorizedError();
    req.user = { id: user, supabaseId: user, email: '' };
    next();
  },
}));

async function account(role: string) {
  const id = randomUUID();
  const assigned = await prisma.role.findUniqueOrThrow({ where: { name: role } });
  return prisma.user.create({ data: {
    id, supabaseId: id, email: id + '@example.test', fullName: 'Synthetic reviewer', status: 'ACTIVE',
    userRoles: { create: { roleId: assigned.id } },
  } });
}

it('records immutable private evidence and exposes it only to the tenant of the exact lease', async () => {
  await authorizationService.seedRolesAndPermissions();
  const [admin, owner, other] = await Promise.all([account('ADMIN'), account('TENANT'), account('TENANT')]);
  const property = await prisma.property.create({ data: { reference: randomUUID(), name: 'Tagged damage UAT' } });
  const unit = await prisma.unit.create({ data: { propertyId: property.id, reference: randomUUID(), unitType: 'BEDSITTER', monthlyRent: 1000 } });
  const tenant = await prisma.tenant.create({ data: {
    userId: owner.id, firstName: 'Synthetic', lastName: 'Tenant', reference: randomUUID(), phoneNumber: '+254700000123',
  } });
  async function lease(start: string, end: string) {
    return prisma.lease.create({ data: {
      tenantId: tenant.id, unitId: unit.id, leaseType: 'FIXED_TERM', status: 'EXPIRED', reference: randomUUID(),
      startDate: new Date(start), endDate: new Date(end), monthlyRent: '1000', rentDueDay: 1, depositAmount: '500',
    } });
  }
  const [subject, differentLease] = await Promise.all([
    lease('2025-01-01', '2025-02-01'), lease('2025-02-02', '2025-03-01'),
  ]);
  const photo = (await sharp({ create: {
    width: 8, height: 8, channels: 3, background: 'white',
  } }).withExif({ IFD0: { Artist: 'Private metadata' } }).jpeg().toBuffer()).toString('base64');
  const api = request(createApp());
  const route = '/v1/api/leases/' + subject.id + '/damage-reports';
  const input = { description: 'Synthetic UAT door damage', photo };
  const record = (user: string, body: object = input) => api.post(route).set('x-test-user', user).send(body);
  await api.get(route).expect(401);
  await record(owner.id).expect(403);
  await record(admin.id, { ...input, photo: 'abcd' }).expect(400);
  const spy = vi.spyOn(auditService, 'logInTransaction').mockRejectedValueOnce(new Error('forced rollback'));
  try {
    await record(admin.id).expect(500);
  } finally {
    spy.mockRestore();
  }
  expect(await prisma.leaseDamageReport.count({ where: { leaseId: subject.id } })).toBe(0);
  const { body: report } = await record(admin.id).expect(201);
  expect(report).toMatchObject({ reference: subject.reference + '-DMG-001', description: input.description, recorder: 'Synthetic reviewer' });
  expect(report).not.toHaveProperty('photo');
  expect(report).not.toHaveProperty('recordedBy');
  expect(await prisma.auditLog.count({ where: { entityId: report.id, action: 'LEASE_DAMAGE_REPORT_RECORDED' } })).toBe(1);
  const { body } = await api.get(route).set('x-test-user', owner.id).expect(200).expect('Cache-Control', 'private, no-store');
  expect(body.reports).toEqual([report]);
  await api.get(route).set('x-test-user', other.id).expect(404);
  const next = await Promise.all([record(admin.id).expect(201), record(admin.id).expect(201)]);
  expect(next.map(({ body }) => body.reference).sort()).toEqual([
    subject.reference + '-DMG-002', subject.reference + '-DMG-003',
  ]);
  const separate = await api.post('/v1/api/leases/' + differentLease.id + '/damage-reports')
    .set('x-test-user', admin.id).send(input).expect(201);
  expect(separate.body.reference).toBe(differentLease.reference + '-DMG-001');
  const image = route + '/' + report.id + '/photo';
  await api.get(image).set('x-test-user', other.id).expect(404);
  await api.get('/v1/api/leases/' + differentLease.id + '/damage-reports/' + report.id + '/photo')
    .set('x-test-user', owner.id).expect(404);
  const response = await api.get(image).set('x-test-user', owner.id).expect(200)
    .expect('Content-Type', /image\/jpeg/).expect('Cache-Control', 'private, no-store');
  expect((await sharp(response.body as Buffer).metadata()).exif).toBeUndefined();
  const pdfRoute = route + '/' + report.id + '/pdf';
  await api.get(pdfRoute).expect(401);
  await api.get(pdfRoute).set('x-test-user', other.id).expect(404);
  await api.get('/v1/api/leases/' + differentLease.id + '/damage-reports/' + report.id + '/pdf')
    .set('x-test-user', owner.id).expect(404);
  const pdf = await readPdf(api.get(pdfRoute).set('x-test-user', owner.id))
    .expect(200).expect('Content-Type', /application\/pdf/)
    .expect('Content-Disposition', /attachment/).expect('Cache-Control', 'private, no-store');
  expect((await PDFDocument.load(pdf.body as Buffer)).getTitle()).toBe('Damage report');
  expect((pdf.body as Buffer).toString('latin1')).toContain('/Subtype /Image');
  await expect(prisma.leaseDamageReport.update({ where: { id: report.id }, data: { description: 'Changed' } })).rejects.toThrow();
  expect((await prisma.lease.findUniqueOrThrow({ where: { id: subject.id } })).depositAmount.toString()).toBe('500');
}, 30000);
