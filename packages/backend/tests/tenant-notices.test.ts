import { readPdf } from './pdf-response';
import { PDFDocument } from 'pdf-lib';
import { noticeDates } from '../src/modules/tenant-notice-routes';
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
  return { account, staff, unit, lease };
}

it('enforces 30 Nairobi calendar days, isolation, and one final decision', async () => {
  const f = await fixture();
  const other = await fixture();
  const path = '/v1/api/tenant/notices';
  const review = '/v1/api/admin/tenant-notices';
  const submit = (account: string, offset: number) =>
    app
      .post(path)
      .set('x-test-user', account)
      .send({
        leaseId: f.lease.id,
        moveOutOn: day(offset).toISOString().slice(0, 10),
      });
  await app.get(path).expect(401);
  await app.get(review).set('x-test-user', f.account.id).expect(403);
  await submit(other.account.id, 30).expect(404);
  await submit(f.account.id, 29).expect(409);

  const concurrent = await Promise.all([
    submit(f.account.id, 30),
    submit(f.account.id, 30),
  ]);
  expect(concurrent.map((result) => result.status).sort()).toEqual([201, 409]);
  const saved = concurrent.find((result) => result.status === 201)!.body;
  expect(saved.moveOutOn).toBe(saved.earliestMoveOutOn);
  const invisible = await app
    .get(path)
    .set('x-test-user', other.account.id)
    .expect(200);
  expect(invisible.body.notices).toEqual([]);
  await app
    .post(path + '/' + saved.id + '/withdraw')
    .set('x-test-user', other.account.id)
    .expect(404);

  const pending = await app
    .get(review + '/status-summary')
    .set('x-test-user', f.staff.id)
    .expect(200);
  expect(pending.body.counts.SUBMITTED).toBeGreaterThan(0);
  const decide = () =>
    app
      .post(review + '/' + saved.id + '/decision')
      .set('x-test-user', f.staff.id)
      .send({
        status: 'ACCEPTED',
        message: 'Please arrange the exit inspection.',
      });
  const failAudit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Forced audit failure'));
  try {
    await decide().expect(500);
  } finally {
    failAudit.mockRestore();
  }
  expect(
    (await prisma.tenantNotice.findUniqueOrThrow({ where: { id: saved.id } }))
      .status,
  ).toBe('SUBMITTED');
  await decide().expect(200);
  const pdfSuffix = '/' + saved.id + '/pdf';
  await app.get(path + pdfSuffix).expect(401);
  await app.get(path + pdfSuffix).set('x-test-user', other.account.id).expect(404);
  await app.get(review + pdfSuffix).set('x-test-user', f.account.id).expect(403);
  for (const [url, actor] of [[path, f.account.id], [review, f.staff.id]]) {
    const pdf = await readPdf(app.get(url + pdfSuffix).set('x-test-user', actor))
      .expect(200).expect('Content-Type', /application\/pdf/)
      .expect('Content-Disposition', /attachment/).expect('Cache-Control', 'private, no-store');
    expect((await PDFDocument.load(pdf.body as Buffer)).getTitle()).toBe('Tenant move-out notice');
  }
  await decide().expect(409);
  await app
    .post(path + '/' + saved.id + '/withdraw')
    .set('x-test-user', f.account.id)
    .expect(409);
  const status = await app
    .get(path + '/status-summary')
    .set('x-test-user', f.account.id)
    .expect(200);
  expect(status.body.counts).toEqual({ ACCEPTED: 1 });
  const inbox = await app
    .get(path)
    .set('x-test-user', f.account.id)
    .expect(200);
  expect(inbox.body.notices[0]).toMatchObject({
    status: 'ACCEPTED',
    message: 'Please arrange the exit inspection.',
  });
  expect(
    (await prisma.lease.findUniqueOrThrow({ where: { id: f.lease.id } }))
      .status,
  ).toBe('ACTIVE');
  expect(
    (await prisma.unit.findUniqueOrThrow({ where: { id: f.unit.id } })).status,
  ).toBe('OCCUPIED');
  expect(
    await prisma.auditLog.count({
      where: { entityId: saved.id, action: 'TENANT_NOTICE_ACCEPTED' },
    }),
  ).toBe(1);
});

it('calculates the notice date across Nairobi midnight and a year boundary', () => {
  expect(
    noticeDates(new Date('2026-12-01T20:59:59Z'))
      .earliest.toISOString()
      .slice(0, 10),
  ).toBe('2026-12-31');
  expect(
    noticeDates(new Date('2026-12-01T21:00:00Z'))
      .earliest.toISOString()
      .slice(0, 10),
  ).toBe('2027-01-01');
});
