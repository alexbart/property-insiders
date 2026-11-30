import { disclosureScope } from '../src/modules/finance/landlord-reporting';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { parse } from 'csv-parse/sync';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import {
  allocate,
  capturePayment,
  confirmPayment,
  postRent,
  reverseAllocation,
} from '../src/modules/finance/finance-posting';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const userId = req.header('x-test-user');
    if (!userId) throw new UnauthorizedError();
    req.user = { id: userId, supabaseId: userId, email: '' };
    next();
  },
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const api = '/v1/api';
const root = api + '/landlord/finance/properties';
const adminRoot = api + '/admin/landlord-disclosure';
const grants = api + '/admin/landlord-financial-grants';
const businessDate = (offset = 0) =>
  nairobiDate(new Date(Date.now() + offset * 86400000));
async function user(roleName: string) {
  const role = await prisma.role.upsert({
    where: { name: roleName },
    create: { name: roleName },
    update: {},
  });
  return prisma.user.create({
    data: {
      email: randomUUID() + '@example.test',
      supabaseId: randomUUID(),
      userRoles: { create: { roleId: role.id } },
    },
  });
}
async function fixture() {
  const app = createApp();
  const admin = await user('ADMIN');
  const checker = await user('ADMIN');
  const owner = await user('LANDLORD');
  const landlord = await prisma.landlord.create({
    data: { name: 'Owner', type: 'INDIVIDUAL', userId: owner.id },
  });
  const property = await prisma.property.create({
    data: {
      name: '=Private, "property"\nsecond line',
      reference: randomUUID(),
    },
  });
  const share = await prisma.ownershipShare.create({
    data: {
      landlordId: landlord.id,
      propertyId: property.id,
      percentage: 100,
      startDate: new Date(businessDate(-10)),
    },
  });
  const unit = await prisma.unit.create({
    data: {
      propertyId: property.id,
      reference: randomUUID(),
      unitType: 'ONE_BEDROOM',
      monthlyRent: '150.00',
    },
  });
  const tenantUser = await user('TENANT');
  const tenant = await prisma.tenant.create({
    data: {
      reference: randomUUID(),
      firstName: 'PRIVATE TENANT',
      lastName: 'NAME',
      phoneNumber: '+254700000000',
      userId: tenantUser.id,
    },
  });
  const lease = await prisma.lease.create({
    data: {
      reference: randomUUID(),
      unitId: unit.id,
      tenantId: tenant.id,
      status: 'ACTIVE',
      leaseType: 'PERIODIC',
      activatedAt: new Date(),
      startDate: new Date(businessDate(-90)),
      monthlyRent: '150.00',
      depositAmount: '0',
      rentDueDay: 1,
    },
  });
  const actor = { id: admin.id, requestId: randomUUID() };
  const scope = { landlordId: landlord.id, propertyId: property.id };
  const get = (path: string, who = owner.id) =>
    request(app).get(path).set('x-test-user', who);
  const send = (path: string, value: object, who = admin.id) =>
    request(app).post(path).set('x-test-user', who).send(value);
  const fields = [
    'RENT_BILLED',
    'RENT_ALLOCATED',
    'RENT_OUTSTANDING',
    'RENT_OVERDUE',
  ];
  const input = {
    startDate: businessDate(-5),
    endDate: businessDate(),
    fields: fields.join(','),
  };
  const urls = {
    statement: root + '/' + property.id + '/statement',
    export: root + '/' + property.id + '/export',
    dashboard: root + '/' + property.id + '/dashboard',
  };
  async function issue(overrides: object = {}) {
    const review = (
      await get(grants + '/review', admin.id)
        .query(scope)
        .expect(200)
    ).body;
    const payload = {
      ...scope,
      userId: owner.id,
      identityRevision: review.landlord.identityRevision,
      episodeKey: review.episodeKey,
      reportStart: input.startDate,
      reportEnd: input.endDate,
      fields,
      dashboard: true,
      statements: true,
      export: true,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      evidenceReference: 'Identity registration file',
      reason: 'Verified current ownership',
      ...overrides,
    };
    return (await send(grants, payload).expect(201)).body.id as string;
  }
  function verify(who = admin.id) {
    return send(
      adminRoot + '/identities/' + landlord.id,
      {
        userId: owner.id,
        identityRevision: 0,
        method: 'INDIVIDUAL_IDENTITY',
        evidenceReference: 'Independently inspected ID register',
      },
      who,
    );
  }
  async function charge(day = businessDate()) {
    return postRent(
      {
        leaseId: lease.id,
        amountMinor: 15000n,
        periodStart: day,
        periodEnd: day,
        dueDate: day,
      },
      actor,
    );
  }
  return {
    admin,
    checker,
    owner,
    landlord,
    property,
    share,
    unit,
    lease,
    actor,
    tenantUser,
    get,
    send,
    urls,
    input,
    issue,
    verify,
    charge,
  };
}

it('requires verified identity, one complete grant and the enabled flag, and emits only scoped JSON and CSV', async () => {
  const f = await fixture();
  const grantId = await f.issue();
  await f.get(root).expect(404);
  vi.stubEnv('LANDLORD_FINANCIAL_REPORTING_ENABLED', 'true');
  await f.get(f.urls.statement).query(f.input).expect(404);
  await f.verify(f.owner.id).expect(403);
  await f.verify().expect(201);
  await f.get(root, f.tenantUser.id).expect(404);
  expect((await f.get(root).expect(200)).body.rows).toHaveLength(1);
  await f
    .get(f.urls.statement)
    .query({ ...f.input, fields: 'RENT_ADJUSTMENTS' })
    .expect(404);
  await f.issue({ fields: ['RENT_ADJUSTMENTS'], export: false });
  await f
    .get(f.urls.statement)
    .query({ ...f.input, fields: 'RENT_ADJUSTMENTS,RENT_BILLED' })
    .expect(404);
  await f
    .get(f.urls.export)
    .query({ ...f.input, fields: 'RENT_ADJUSTMENTS' })
    .expect(404);
  const unknown = await f
    .get(root + '/' + randomUUID() + '/statement')
    .query(f.input)
    .expect(404);
  const wrong = await f
    .get(f.urls.statement)
    .query({ ...f.input, startDate: businessDate(-6) })
    .expect(404);
  expect(wrong.body.error.message).toBe(unknown.body.error.message);
  const rent = await f.charge();
  const restricted = await f.charge(businessDate(-12));
  const payment = await capturePayment(
    {
      method: 'MPESA',
      code: randomUUID().replaceAll('-', ''),
      amountMinor: 25000n,
      payerName: 'PRIVATE PAYER',
      transactionAt: new Date(Date.now() - 86400000),
    },
    f.actor,
  );
  await confirmPayment(payment.id, { ...f.actor, id: f.checker.id });
  await allocate(payment.id, { rentChargeId: restricted.id }, 5000n, f.actor);
  const applied = await allocate(
    payment.id,
    { rentChargeId: rent.id },
    6000n,
    f.actor,
  );
  await reverseAllocation(applied.id, 'Verified correction', f.actor);
  await allocate(payment.id, { rentChargeId: rent.id }, 3000n, f.actor);
  const response = await f
    .get(f.urls.statement)
    .query(f.input)
    .expect(200)
    .expect('Cache-Control', 'private, no-store');
  expect(response.body.amounts).toEqual({
    RENT_BILLED: '150.00',
    RENT_ALLOCATED: '30.00',
    RENT_OUTSTANDING: '120.00',
    RENT_OVERDUE: '0.00',
  });
  expect(Object.keys(response.body.property).sort()).toEqual([
    'name',
    'reference',
  ]);
  expect(response.text).not.toMatch(
    /PRIVATE TENANT|PRIVATE PAYER|tenantId|leaseId|penalty|unallocated|opening/i,
  );
  const csv = await f
    .get(f.urls.export)
    .query({ ...f.input, recordedThrough: response.body.recordedThrough })
    .expect(200);
  const rows = parse<string[]>(csv.text);
  expect(rows.every((row) => row.length === 2)).toBe(true);
  expect(Object.fromEntries(rows)['Property']).toBe("'" + f.property.name);
  for (const [key, value] of Object.entries(response.body.amounts))
    expect(Object.fromEntries(rows)[key]).toBe(value);
  expect(
    await prisma.auditLog.count({
      where: { entityId: f.property.id, action: 'LANDLORD_STATEMENT_EXPORTED' },
    }),
  ).toBe(1);
  const fail = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit offline'));
  try {
    const rejected = await f.get(f.urls.export).query(f.input).expect(500);
    expect(rejected.headers['content-disposition']).toBeUndefined();
  } finally {
    fail.mockRestore();
  }
  expect(
    await prisma.landlordFinancialGrant.findUnique({ where: { id: grantId } }),
  ).toBeTruthy();
}, 30000);

it('blocks unresolved and disputed obligations until the current mapping has second-admin approval', async () => {
  const f = await fixture();
  vi.stubEnv('LANDLORD_FINANCIAL_REPORTING_ENABLED', 'true');
  await f.issue();
  await f.verify().expect(201);
  const ambiguous = await f.charge(businessDate(-1));
  const req = api + '/finance/attribution/charges/' + ambiguous.id + '/reviews';
  const details = {
    priorReviewId: null,
    decision: 'VERIFIED',
    propertyId: f.property.id,
    unitId: f.unit.id,
    buildingId: null,
    periodStart: businessDate(-1),
    periodEnd: businessDate(-1),
    evidenceReference: 'Archived property assignment',
    reason: 'Period documentation reviewed',
  };
  const blocked = await f.get(f.urls.statement).query(f.input).expect(409);
  expect(blocked.text).not.toContain(ambiguous.id);
  const review = await f.send(req, details).expect(201);
  await f.get(f.urls.dashboard).query(f.input).expect(409);
  const exceptions = adminRoot + '/properties/' + f.property.id + '/exceptions';
  const range = { startDate: f.input.startDate, endDate: f.input.endDate };
  await f.get(exceptions).query(range).expect(403);
  expect(
    (await f.get(exceptions, f.admin.id).query(range).expect(200)).body.rows,
  ).toContainEqual({
    id: ambiguous.id,
    status: 'INDEPENDENT_APPROVAL_REQUIRED',
  });
  const approval = {
    evidenceProvenance: 'Independently checked signed assignment records',
    justification: 'Verified coherent property and unit for full billed period',
  };
  await f
    .send(adminRoot + '/attribution/' + review.body.id, approval)
    .expect(403);
  await f
    .send(adminRoot + '/attribution/' + review.body.id, approval, f.checker.id)
    .expect(201);
  const resolved = await f.get(f.urls.statement).query(f.input).expect(200);
  const disputed = await f
    .send(req, {
      priorReviewId: review.body.id,
      decision: 'DISPUTED',
      periodStart: details.periodStart,
      periodEnd: details.periodEnd,
      evidenceReference: 'Conflicting signed mapping',
      reason: 'Historical assignment reopened',
    })
    .expect(201);
  await f
    .get(f.urls.statement)
    .query({ ...f.input, recordedThrough: resolved.body.recordedThrough })
    .expect(409);
  const cleared = await f
    .send(req, { ...details, priorReviewId: disputed.body.id })
    .expect(201);
  await f
    .send(adminRoot + '/attribution/' + cleared.body.id, approval, f.checker.id)
    .expect(201);
}, 30000);

it('rechecks the pinned grant after generation and blocks a former owner after transfer', async () => {
  const f = await fixture();
  vi.stubEnv('LANDLORD_FINANCIAL_REPORTING_ENABLED', 'true');
  const grantId = await f.issue();
  await f.verify().expect(201);
  await f.charge();
  const real = prisma.$transaction.bind(prisma);
  const original = vi.spyOn(prisma, '$transaction');
  let invalidated = false;
  original.mockImplementation((async (
    callback: unknown,
    options?: { isolationLevel?: string },
  ) => {
    if (options?.isolationLevel === 'ReadCommitted' && !invalidated) {
      invalidated = true;
      await prisma.landlordFinancialGrantEvent.create({
        data: {
          id: randomUUID(),
          grantId,
          kind: 'REVOKED',
          actorId: f.admin.id,
          requestId: randomUUID(),
          reason: 'Revoked during report generation',
        },
      });
    }
    return real(callback as never, options as never);
  }) as typeof prisma.$transaction);
  try {
    const rejected = await f.get(f.urls.export).query(f.input).expect(404);
    expect(invalidated).toBe(true);
    expect(rejected.headers['content-disposition']).toBeUndefined();
  } finally {
    original.mockRestore();
  }
  expect(
    await prisma.auditLog.count({
      where: { entityId: f.property.id, action: 'LANDLORD_STATEMENT_EXPORTED' },
    }),
  ).toBe(0);
  await f.issue();
  await prisma.ownershipShare.update({
    where: { id: f.share.id },
    data: { endDate: new Date(businessDate(-1)) },
  });
  await f.get(f.urls.statement).query(f.input).expect(404);
  await prisma.ownershipShare.create({
    data: {
      landlordId: f.landlord.id,
      propertyId: f.property.id,
      percentage: 100,
      startDate: new Date(businessDate()),
    },
  });
  await f.get(f.urls.statement).query(f.input).expect(404);
}, 30000);

it('scopes late unresolved charges to tracked historical properties and fails closed on missing coverage', async () => {
  vi.stubEnv('LANDLORD_FINANCIAL_REPORTING_ENABLED', 'true');
  const first = await fixture();
  const other = await fixture();
  const migration = '20261201010000_add_historical_rent_attribution';
  const [baseline] = await prisma.$queryRaw<Array<{ finished_at: Date }>>`
    SELECT finished_at FROM "_prisma_migrations" WHERE migration_name=${migration} AND rolled_back_at IS NULL
  `;
  const period = businessDate(-3);
  const from = new Date(businessDate(-8) + 'T00:00:00Z');
  await prisma.unit.update({
    where: { id: first.unit.id },
    data: { createdAt: from },
  });
  const late = await first.charge(period);
  await first.issue();
  await other.issue();
  await first.verify().expect(201);
  await other.verify().expect(201);
  try {
    await prisma.$executeRaw`UPDATE "_prisma_migrations" SET finished_at=${from} WHERE migration_name=${migration} AND rolled_back_at IS NULL`;
    await first.get(first.urls.statement).query(first.input).expect(409);
    await other.get(other.urls.statement).query(other.input).expect(200);
    const exceptions =
      adminRoot + '/properties/' + other.property.id + '/exceptions';
    const range = {
      startDate: other.input.startDate,
      endDate: other.input.endDate,
    };
    expect(
      (await other.get(exceptions, other.admin.id).query(range).expect(200))
        .body.rows,
    ).not.toContainEqual(expect.objectContaining({ id: late.id }));
    await prisma.unit.update({
      where: { id: first.unit.id },
      data: { propertyId: other.property.id },
    });
    // The recorded move occurred after the billed day. Reconstruct the earlier property from the event.
    await first.get(first.urls.statement).query(first.input).expect(409);
    await other.get(other.urls.statement).query(other.input).expect(200);
    const earlierCutoff = new Date();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await prisma.unitAttributionChange.create({
      data: {
        unitId: first.unit.id,
        priorPropertyId: other.property.id,
        nextPropertyId: first.property.id,
        changedOn: new Date(period),
        recordedAt: new Date(),
      },
    });
    await first.get(first.urls.statement).query(first.input).expect(409);
    await other.get(other.urls.statement).query(other.input).expect(409);
    await expect(
      prisma.$transaction((tx) =>
        disclosureScope(tx, range, other.property.id, earlierCutoff),
      ),
    ).resolves.toEqual([]);
    await expect(
      prisma.$transaction((tx) =>
        disclosureScope(tx, range, other.property.id, new Date()),
      ),
    ).rejects.toThrow(/unavailable/);
  } finally {
    await prisma.$executeRaw`UPDATE "_prisma_migrations" SET finished_at=${baseline!.finished_at} WHERE migration_name=${migration} AND rolled_back_at IS NULL`;
  }
  await other.get(other.urls.statement).query(other.input).expect(409);
}, 30000);
