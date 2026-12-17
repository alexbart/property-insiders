import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import {
  allocate,
  capturePayment,
  confirmPayment,
  postRent,
  reverseAllocation,
} from '../src/modules/finance/finance-posting';
import { collectionCounts } from '../src/modules/finance/rent-collections-read';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));

const app = createApp();
const base = '/api/rent-collections';
const period = '2024-01';

afterEach(() => vi.unstubAllEnvs());

async function user(
  roleName: string,
  status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE',
) {
  await prisma.role.createMany({
    data: [{ name: roleName }],
    skipDuplicates: true,
  });
  const role = await prisma.role.findUniqueOrThrow({
    where: { name: roleName },
  });
  return prisma.user.create({
    data: {
      email: randomUUID() + '@example.test',
      supabaseId: randomUUID(),
      status,
      userRoles: { create: { roleId: role.id } },
    },
  });
}

async function contract(actorId: string) {
  const ref = randomUUID();
  const property = await prisma.property.create({
    data: { name: 'Collections ' + ref, reference: ref },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference: ref,
      unitType: 'ONE_BEDROOM',
      monthlyRent: '1000',
    },
  });
  const tenant = await prisma.tenant.create({
    data: {
      reference: ref,
      firstName: 'Rent',
      lastName: 'Fixture',
      phoneNumber: '+254700000001',
    },
  });
  const lease = await prisma.lease.create({
    data: {
      reference: ref,
      tenantId: tenant.id,
      unitId: unit.id,
      status: 'ACTIVE',
      leaseType: 'PERIODIC',
      startDate: new Date('2023-01-01'),
      activatedAt: new Date('2023-01-01'),
      monthlyRent: '1000',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  const actor = { id: actorId, requestId: randomUUID() };
  const post = (dueDate = period + '-01') =>
    postRent(
      {
        leaseId: lease.id,
        amountMinor: 100000n,
        dueDate,
        periodStart: period + '-01',
        periodEnd: period + '-31',
      },
      actor,
    );
  return { property, post, actor, lease };
}

const get = (path: string, id: string) =>
  request(app)
    .get(base + path)
    .set('x-test-user', id);
const assign = (id: string, chargeIds: string[], assigneeId: string) =>
  request(app)
    .post(base + '/follow-ups/batch')
    .set('x-test-user', id)
    .send({ chargeIds, assigneeId, deadline: nairobiDate() });

it('uses the ledger for partial, overdue, paid and missing-charge statuses and deducts reversals', async () => {
  const admin = await user('ADMIN');
  const finance = await user('FINANCE_OFFICER');
  const confirmer = await user('ADMIN');
  await get('', admin.id).expect(404);
  vi.stubEnv('RENT_COLLECTIONS_ENABLED', 'true');
  const { property, post, actor, lease } = await contract(admin.id);
  const listing = (status = 'ALL') =>
    get('', finance.id).query({
      month: period,
      propertyId: property.id,
      status,
    });
  expect((await listing('UNBILLED').expect(200)).body.rows).toEqual([
    expect.objectContaining({ chargeId: null, status: 'UNBILLED' }),
  ]);
  const charge = await post();
  const capture = await capturePayment(
    {
      method: 'MPESA',
      code: randomUUID().replace(/-/g, '').slice(0, 10),
      amountMinor: 100000n,
      transactionAt: new Date(),
      suggestedLeaseId: lease.id,
    },
    actor,
  );

  expect((await listing('REVIEW').expect(200)).body.rows).toEqual([
    expect.objectContaining({
      outstanding: '1000.00',
      pendingPayment: true,
      status: 'OVERDUE',
    }),
  ]);
  await confirmPayment(capture.id, {
    id: confirmer.id,
    requestId: randomUUID(),
  });
  const target = { rentChargeId: charge.id };
  await allocate(capture.id, target, 30000n, actor);
  expect((await listing('OVERDUE').expect(200)).body.rows).toEqual([
    expect.objectContaining({
      status: 'PARTIAL',
      overdue: true,
      allocated: '300.00',
      outstanding: '700.00',
      pendingPayment: false,
    }),
  ]);
  const final = await allocate(capture.id, target, 70000n, actor);
  expect((await listing('PAID').expect(200)).body.rows).toEqual([
    expect.objectContaining({
      status: 'PAID',
      outstanding: '0.00',
      contactPhone: null,
    }),
  ]);
  expect(
    await collectionCounts({ chargeIds: [charge.id] }, new Date()),
  ).toEqual({ outstanding: 0, overdue: 0, recent: 1 });
  await reverseAllocation(final.id, 'Fixture reversal', actor);
  expect((await listing('OVERDUE').expect(200)).body.rows).toEqual([
    expect.objectContaining({ status: 'PARTIAL', outstanding: '700.00' }),
  ]);
}, 20000);

it('uses Nairobi dates so a charge due today stays out of follow-ups', async () => {
  vi.stubEnv('RENT_COLLECTIONS_ENABLED', 'true');
  const admin = await user('ADMIN');
  const employee = await user('AGENT');
  const { property, post } = await contract(admin.id);
  const charge = await post(nairobiDate());
  expect(
    (
      await get('', admin.id)
        .query({ month: period, propertyId: property.id })
        .expect(200)
    ).body.rows,
  ).toEqual([expect.objectContaining({ overdue: false, status: 'AWAITING' })]);
  await assign(admin.id, [charge.id], employee.id).expect(409);
}, 15000);

it('assigns batches once, scopes contact and history, verifies revisions and closes settled cases', async () => {
  vi.stubEnv('RENT_COLLECTIONS_ENABLED', 'true');
  const [admin, employee, coworker, tenant, inactive] = await Promise.all([
    user('ADMIN'),
    user('OPERATIONS_OFFICER'),
    user('AGENT'),
    user('TENANT'),
    user('CARETAKER', 'INACTIVE'),
  ]);
  const { post, actor } = await contract(admin.id);
  const one = await post();
  const two = await (await contract(admin.id)).post();
  const ids = [one.id, two.id];

  await get('', tenant.id).expect(403);
  await get('/notifications', tenant.id).expect(403);
  await get('', employee.id).expect(403);
  await assign(employee.id, ids, employee.id).expect(403);
  await assign(admin.id, ids, inactive.id).expect(400);
  await assign(admin.id, ids, tenant.id).expect(400);
  await assign(admin.id, [one.id, 'missing-charge'], employee.id).expect(409);

  const responses = await Promise.all([
    assign(admin.id, ids, employee.id).expect(201),
    assign(admin.id, [one.id, ...ids], employee.id).expect(201),
  ]);
  expect(responses.map((response) => response.body)).toEqual(
    expect.arrayContaining([
      { assigned: 2, alreadyAssigned: 0 },
      { assigned: 0, alreadyAssigned: 2 },
    ]),
  );
  expect(
    (await get('/notifications', employee.id).expect(200)).body,
  ).toMatchObject({ assigned: 2, outstanding: 0 });
  expect(
    (await get('', coworker.id).query({ view: 'MINE' }).expect(200)).body.total,
  ).toBe(0);
  expect(
    (await get('', employee.id).query({ view: 'MINE' }).expect(200)).body.rows,
  ).toEqual(
    expect.arrayContaining(
      ids.map((chargeId) =>
        expect.objectContaining({ chargeId, contactPhone: '+254700000001' }),
      ),
    ),
  );

  const path = '/follow-ups/' + one.id;
  const contact = {
    kind: 'CONTACT_RECORDED',
    outcome: 'PROMISED',
    promisedOn: nairobiDate(),
    note: 'Tenant called',
    revision: 0,
  };
  const update = (id: string, data: object) =>
    request(app)
      .patch(base + path)
      .set('x-test-user', id)
      .send(data);
  await get(path + '/history', coworker.id).expect(404);
  await update(coworker.id, contact).expect(404);
  await update(employee.id, contact).expect(204);
  await update(employee.id, contact).expect(409);
  await update(admin.id, {
    kind: 'REASSIGNED',
    assigneeId: coworker.id,
    revision: 1,
    deadline: nairobiDate(),
  }).expect(204);
  await get(path + '/history', employee.id).expect(404);
  expect(
    (await get(path + '/history', coworker.id).expect(200)).body.rows,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'CONTACT_RECORDED',
        details: expect.objectContaining({ note: 'Tenant called' }),
      }),
    ]),
  );

  const cash = await capturePayment(
    { method: 'CASH', amountMinor: 100000n, transactionAt: new Date() },
    actor,
  );
  await confirmPayment(cash.id, actor);
  await allocate(cash.id, { rentChargeId: one.id }, 100000n, actor);
  expect(
    (await get('/notifications', coworker.id).expect(200)).body.assigned,
  ).toBe(0);
  expect(
    (await get('', coworker.id).query({ view: 'MINE' }).expect(200)).body.rows,
  ).toEqual([
    expect.objectContaining({
      status: 'PAID',
      task: expect.objectContaining({ settled: true }),
    }),
  ]);
  await update(coworker.id, { ...contact, revision: 2 }).expect(409);
}, 30000);
