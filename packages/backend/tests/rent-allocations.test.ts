import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import {
  capturePayment,
  confirmPayment,
  postRent,
} from '../src/modules/finance/finance-posting';
import { nairobiDate } from '../src/lib/yearly-reference';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
const app = createApp();
const base = (id: string) => `/api/finance/payments/${id}/allocations`;
const post = (path: string, userId: string) =>
  request(app).post(path).set('x-test-user', userId);
const get = (path: string, userId: string) =>
  request(app).get(path).set('x-test-user', userId);
const actor = (id: string) => ({ id, requestId: randomUUID() });

async function user(name = 'ADMIN') {
  await prisma.role.createMany({ data: [{ name }], skipDuplicates: true });
  const role = await prisma.role.findUniqueOrThrow({ where: { name } });
  return prisma.user.create({
    data: {
      email: `${randomUUID()}@example.test`,
      supabaseId: randomUUID(),
      userRoles: { create: { roleId: role.id } },
    },
  });
}

async function fixture() {
  const [maker, checker, portal] = await Promise.all([
    user(),
    user(),
    user('TENANT'),
  ]);
  const contract = async (
    tenantId?: string,
    month = '01',
    amountMinor = 1500000n,
  ) => {
    const reference = randomUUID();
    const property = await prisma.property.create({
      data: { reference, name: reference },
    });
    const unit = await prisma.unit.create({
      data: {
        propertyId: property.id,
        reference,
        unitType: 'ONE_BEDROOM',
        monthlyRent: '15000',
      },
    });
    const resolved =
      tenantId ??
      (
        await prisma.tenant.create({
          data: {
            reference,
            firstName: 'Rental',
            lastName: 'Tenant',
            phoneNumber: '+254700000000',
            ...(month === '01' ? { userId: portal.id } : {}),
          },
        })
      ).id;
    const lease = await prisma.lease.create({
      data: {
        reference,
        tenantId: resolved,
        unitId: unit.id,
        status: 'ACTIVE',
        leaseType: 'PERIODIC',
        startDate: new Date('2024-01-01'),
        activatedAt: new Date(),
        monthlyRent: '15000',
        depositAmount: '0',
        rentDueDay: 1,
      },
    });
    const charge = await postRent(
      {
        leaseId: lease.id,
        amountMinor,
        periodStart: `2024-${month}-01`,
        periodEnd: `2024-${month}-28`,
        dueDate: `2024-${month}-01`,
      },
      actor(maker.id),
    );
    return { tenantId: resolved, lease, charge };
  };
  const receipt = async (amountMinor = 1000000n, pending = false) => {
    const captured = await capturePayment(
      {
        method: 'MPESA',
        code: randomUUID().replace(/-/g, ''),
        amountMinor,
        transactionAt: new Date(Date.now() - 86400000),
        payerName: 'Third party',
      },
      actor(maker.id),
    );
    return pending ? captured : confirmPayment(captured.id, actor(checker.id));
  };
  return { admin: maker.id, portal: portal.id, contract, receipt };
}
const item = (rentChargeId: string, amount: string) => ({
  rentChargeId,
  amount,
});
type Plan = { tenantId: string; items: ReturnType<typeof item>[] };
const preview = async (id: string, admin: string, plan: Plan) =>
  (
    await post(base(id) + '/preview', admin)
      .send(plan)
      .expect(200)
  ).body;
const apply = (
  id: string,
  admin: string,
  plan: Plan,
  fingerprint: string,
  key = randomUUID(),
) =>
  post(base(id), admin)
    .set('Idempotency-Key', key)
    .send({ ...plan, fingerprint, confirmed: true });

it('settles partial rent exactly, preserves historical reporting and keeps staff history private', async () => {
  const { admin, portal, contract, receipt } = await fixture();
  const { charge, lease, tenantId } = await contract();
  const payment = await receipt();
  const second = await receipt(500001n);
  const rest = { tenantId, items: [item(charge.id, '5000.00')] };
  const stale = await preview(second.id, admin, rest);
  const plan = { tenantId, items: [item(charge.id, '10000.00')] };
  const proposal = await preview(payment.id, admin, plan);
  expect(proposal).toMatchObject({
    availableBefore: '10000.00',
    remaining: '0.00',
    rows: [{ outstandingBefore: '15000.00', outstandingAfter: '5000.00' }],
  });
  expect(
    await prisma.paymentAllocation.count({ where: { paymentId: payment.id } }),
  ).toBe(0);
  const before = new Date();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const key = randomUUID();
  const retry = () =>
    apply(payment.id, admin, plan, proposal.fingerprint, key).expect(201);
  const [created, replayed] = await Promise.all([retry(), retry()]);
  const first = created.body;
  expect(replayed.body).toEqual(first);
  expect(first.recordedAt > before.toISOString()).toBe(true);
  expect(first.effectiveDate).toBe(nairobiDate());
  expect(
    (
      await apply(payment.id, admin, plan, proposal.fingerprint, key).expect(
        201,
      )
    ).body,
  ).toEqual(first);
  await apply(
    payment.id,
    admin,
    { ...plan, items: [item(charge.id, '9999.99')] },
    proposal.fingerprint,
    key,
  ).expect(409);
  const route = `/api/leases/${lease.id}/financial-summary`;
  const past = await get(
    route + '?recordedThrough=' + encodeURIComponent(before.toISOString()),
    portal,
  ).expect(200);
  expect(past.body.balances).toMatchObject({
    totalOutstanding: '15000.00',
    allocations: '0.00',
  });
  const now = await get(route, portal).expect(200);
  expect(now.body.balances).toMatchObject({
    totalOutstanding: '5000.00',
    allocations: '10000.00',
    unallocated: null,
  });
  await get(base(payment.id), portal).expect(403);
  for (const name of ['PROPERTY_MANAGER', 'LANDLORD'])
    await get(base(payment.id), (await user(name)).id).expect(403);
  const detail = (
    await get('/api/finance/rent-charges/' + charge.id, portal).expect(200)
  ).body;
  expect(detail.relatedAllocations).toMatchObject([
    { reference: first.allocations[0].reference, amount: '10000.00' },
  ]);
  expect(JSON.stringify(detail.relatedAllocations)).not.toContain(payment.id);
  await apply(second.id, admin, rest, stale.fingerprint).expect(409);
  expect(
    (
      await apply(
        second.id,
        admin,
        rest,
        (await preview(second.id, admin, rest)).fingerprint,
      ).expect(201)
    ).body.remaining,
  ).toBe('0.01');
  await post(base(second.id) + '/preview', admin)
    .send({ tenantId, items: [item(charge.id, '0.01')] })
    .expect(409);
}, 20000);

it('allows cross-lease splits for one tenant and rejects mixed, duplicate, inactive or oversized instructions', async () => {
  const { admin, contract, receipt } = await fixture();
  const first = await contract(undefined, '01', 500n);
  const second = await contract(first.tenantId, '02', 1000n);
  const outside = await contract(undefined, '03');
  const payment = await receipt(1200n);
  const route = base(payment.id);
  const draft = await prisma.rentCharge.create({
    data: {
      reference: randomUUID(),
      leaseId: first.lease.id,
      actorId: admin,
      status: 'DRAFT',
      amountMinor: 1000n,
      effectiveDate: new Date(nairobiDate()),
      periodStart: new Date('2024-04-01'),
      periodEnd: new Date('2024-04-30'),
      dueDate: new Date('2024-04-01'),
    },
  });
  const options = (
    await get(
      route + '/eligible-charges?tenantId=' + first.tenantId,
      admin,
    ).expect(200)
  ).body;
  expect(
    options.rows.map((row: { id: string; suggested: string }) => [
      row.id,
      row.suggested,
    ]),
  ).toEqual([
    [first.charge.id, '5.00'],
    [second.charge.id, '7.00'],
  ]);
  const review = (items: Plan['items']) =>
    post(route + '/preview', admin).send({ tenantId: first.tenantId, items });
  await review([item(draft.id, '1')]).expect(409);
  await review([
    item(first.charge.id, '1'),
    item(outside.charge.id, '1'),
  ]).expect(409);
  await review([item(first.charge.id, '1'), item(first.charge.id, '1')]).expect(
    400,
  );
  await review([
    item(first.charge.id, '5'),
    item(second.charge.id, '8'),
  ]).expect(409);
  for (const invalid of ['0', '-1', '0.001', '1000000000000'])
    await review([item(first.charge.id, invalid)]).expect(400);
  const plan = {
    tenantId: first.tenantId,
    items: [item(first.charge.id, '5'), item(second.charge.id, '6.99')],
  };
  const pending = await receipt(1200n, true);
  await post(base(pending.id) + '/preview', admin)
    .send(plan)
    .expect(409);
  const result = (
    await apply(
      payment.id,
      admin,
      plan,
      (await preview(payment.id, admin, plan)).fingerprint,
    ).expect(201)
  ).body;
  expect(result).toMatchObject({
    remaining: '0.01',
    allocations: [
      { rentChargeId: first.charge.id },
      { rentChargeId: second.charge.id },
    ],
  });
  await post(route + '/preview', admin)
    .send({
      tenantId: outside.tenantId,
      items: [item(outside.charge.id, '0.01')],
    })
    .expect(409);
}, 20000);

it('rolls back a split when the second audit fails and safely retries the entire request', async () => {
  const { admin, contract, receipt } = await fixture();
  const first = await contract(undefined, '01', 1000n);
  const second = await contract(first.tenantId, '02', 1000n);
  const payment = await receipt(2000n);
  const plan = {
    tenantId: first.tenantId,
    items: [item(first.charge.id, '10'), item(second.charge.id, '10')],
  };
  const proposal = await preview(payment.id, admin, plan);
  const key = randomUUID();
  const original = auditService.logInTransaction.bind(auditService);
  let calls = 0;
  const failure = vi
    .spyOn(auditService, 'logInTransaction')
    .mockImplementation(async (tx, input) => {
      if (input.action === 'PAYMENT_ALLOCATED' && ++calls === 2)
        throw new Error('Required audit unavailable');
      return original(tx, input);
    });
  try {
    await apply(payment.id, admin, plan, proposal.fingerprint, key).expect(500);
  } finally {
    failure.mockRestore();
  }
  expect(
    await prisma.paymentAllocation.count({ where: { paymentId: payment.id } }),
  ).toBe(0);
  expect(
    await prisma.paymentAllocationRequest.count({
      where: { paymentId: payment.id },
    }),
  ).toBe(0);
  const result = (
    await apply(payment.id, admin, plan, proposal.fingerprint, key).expect(201)
  ).body;
  expect(
    await prisma.auditLog.count({
      where: {
        entityId: {
          in: result.allocations.map((row: { id: string }) => row.id),
        },
      },
    }),
  ).toBe(2);
}, 20000);

it('rejects stale plans when either payment or charge is posted concurrently', async () => {
  const { admin, contract, receipt } = await fixture();
  const first = await contract(undefined, '01', 1000n);
  const second = await contract(first.tenantId, '02', 1000n);
  const [one, two] = await Promise.all([receipt(1600n), receipt(1600n)]);
  const left = {
    tenantId: first.tenantId,
    items: [item(first.charge.id, '8'), item(second.charge.id, '8')],
  };
  const right = {
    tenantId: first.tenantId,
    items: [item(second.charge.id, '8'), item(first.charge.id, '8')],
  };
  const [a, b, c] = await Promise.all([
    preview(one.id, admin, left),
    preview(one.id, admin, right),
    preview(two.id, admin, right),
  ]);
  const outcomes = await Promise.all([
    apply(one.id, admin, left, a.fingerprint),
    apply(one.id, admin, right, b.fingerprint),
    apply(two.id, admin, right, c.fingerprint),
  ]);
  expect(outcomes.map((response) => response.status).sort()).toEqual([
    201, 409, 409,
  ]);
  expect(
    await prisma.paymentAllocation.count({
      where: { rentChargeId: { in: [first.charge.id, second.charge.id] } },
    }),
  ).toBe(2);
}, 20000);

it('finds same-name synthetic tenants and posts only to the verified lease and charge', async () => {
  const { admin, contract, receipt } = await fixture();
  const selected = await contract();
  const other = await contract(undefined, '02');
  const firstName = 'Uat' + randomUUID().slice(0, 8);
  await prisma.tenant.updateMany({
    where: { id: { in: [selected.tenantId, other.tenantId] } },
    data: { firstName, lastName: 'Allocation' },
  });

  const lookup = await get(
    '/api/tenants?search=' + encodeURIComponent(firstName + ' Allocation'),
    admin,
  ).expect(200);
  expect(lookup.body.tenants).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: selected.tenantId, reference: selected.lease.reference }),
    expect.objectContaining({ id: other.tenantId, reference: other.lease.reference }),
  ]));

  const payment = await receipt(10000n);
  const route = base(payment.id);
  const charges = await get(route + '/eligible-charges?tenantId=' + selected.tenantId, admin)
    .expect(200);
  expect(charges.body.rows).toEqual([
    expect.objectContaining({
      id: selected.charge.id,
      reference: selected.charge.reference,
      leaseReference: selected.lease.reference,
    }),
  ]);
  await post(route + '/preview', admin)
    .send({ tenantId: selected.tenantId, items: [item(other.charge.id, '40.00')] })
    .expect(409);
  const plan = { tenantId: selected.tenantId, items: [item(selected.charge.id, '40.00')] };
  const proposal = await preview(payment.id, admin, plan);
  expect(proposal).toMatchObject({
    remaining: '60.00',
    rows: [{ outstandingAfter: '14960.00' }],
  });
  const posted = await apply(payment.id, admin, plan, proposal.fingerprint).expect(201);
  expect(posted.body.remaining).toBe('60.00');
  expect(await prisma.paymentAllocation.findMany({
    where: { paymentId: payment.id },
    select: { rentChargeId: true, allocatedAmountMinor: true },
  })).toEqual([{ rentChargeId: selected.charge.id, allocatedAmountMinor: 4000n }]);
}, 20000);
