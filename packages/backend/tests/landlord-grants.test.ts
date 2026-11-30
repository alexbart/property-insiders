import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import { authorizationService } from '../src/security/authorization-service';
import { Permission } from '../src/security/permissions';
import { matchingFinancialGrant } from '../src/modules/landlord-grants/grant-service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
const app = createApp();
const endpoint = '/v1/api/admin/landlord-financial-grants';
const date = (offset = 0) =>
  nairobiDate(new Date(Date.now() + offset * 86400000));

async function account(roleName: string) {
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
  const admin = await account('ADMIN');
  const user = await account('LANDLORD');
  const landlord = await prisma.landlord.create({
    data: { name: 'Owner', type: 'INDIVIDUAL', userId: user.id },
  });
  const property = await prisma.property.create({
    data: { name: 'Grant property', reference: randomUUID() },
  });
  const share = await prisma.ownershipShare.create({
    data: {
      propertyId: property.id,
      landlordId: landlord.id,
      startDate: new Date(date(-10)),
      percentage: '50.00',
    },
  });
  const scope = { landlordId: landlord.id, propertyId: property.id };
  const get = (path: string, actor = admin.id) =>
    request(app).get(path).set('x-test-user', actor);
  const post = (path: string, body: object, actor = admin.id) =>
    request(app).post(path).set('x-test-user', actor).send(body);
  async function grantInput() {
    const { body } = await get(endpoint + '/review')
      .query(scope)
      .expect(200);
    return {
      ...scope,
      userId: user.id,
      identityRevision: body.landlord.identityRevision,
      episodeKey: body.episodeKey,
      reportStart: date(-8),
      reportEnd: date(),
      fields: ['RENT_BILLED'],
      dashboard: true,
      statements: true,
      export: false,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      evidenceReference: 'Verified case case-123',
      reason: 'Confirmed linked identity and ownership',
    };
  }
  const match = (
    overrides: Partial<Parameters<typeof matchingFinancialGrant>[1]> = {},
    now = new Date(),
  ) =>
    matchingFinancialGrant(
      prisma,
      {
        ...scope,
        userId: user.id,
        reportStart: date(-3),
        reportEnd: date(),
        fields: ['RENT_BILLED'],
        action: 'statements',
        ...overrides,
      },
      now,
    );
  return {
    admin,
    user,
    landlord,
    property,
    share,
    scope,
    get,
    post,
    grantInput,
    match,
  };
}

it('requires one complete grant and leaves all landlord report routes disabled', async () => {
  const protection = await prisma.$queryRaw<Array<{ relrowsecurity: boolean }>>`
    SELECT relrowsecurity FROM pg_class WHERE oid IN (
      'landlord_financial_grants'::regclass, 'landlord_financial_grant_events'::regclass
    )
  `;
  expect(protection).toEqual([
    { relrowsecurity: true },
    { relrowsecurity: true },
  ]);
  const f = await fixture();
  expect(await f.match()).toBeNull();
  const input = await f.grantInput();
  const first = await f.post(endpoint, input).expect(201);
  expect(await f.match()).toEqual({ id: first.body.id });
  expect(await f.match({ action: 'export' })).toBeNull();
  expect(await f.match({ reportStart: date(-9) })).toBeNull();
  expect(await f.match({ propertyId: randomUUID() })).toBeNull();
  expect(await f.match({}, new Date(Date.now() + 7200000))).toBeNull();
  await f
    .post(endpoint, { ...input, fields: ['RENT_OVERDUE'], export: true })
    .expect(201);
  expect(await f.match({ fields: ['RENT_BILLED', 'RENT_OVERDUE'] })).toBeNull();
  expect(
    await f.match({ fields: ['RENT_BILLED'], action: 'export' }),
  ).toBeNull();
  expect(
    await f.match({ fields: ['RENT_OVERDUE'], action: 'export' }),
  ).toBeTruthy();
  for (const role of ['LANDLORD', 'PROPERTY_MANAGER', 'TENANT']) {
    const actor = role === 'LANDLORD' ? f.user : await account(role);
    await f
      .get(endpoint + '/review', actor.id)
      .query(f.scope)
      .expect(403);
    await f.post(endpoint, input, actor.id).expect(403);
    await f.get('/v1/api/finance/dashboard', actor.id).expect(403);
    await f
      .get(
        '/v1/api/finance/statements/properties/' + f.property.id + '/export',
        actor.id,
      )
      .expect(403);
    await f.get('/v1/api/landlord/finance/dashboard', actor.id).expect(404);
  }
  await expect(
    prisma.landlordFinancialGrant.update({
      where: { id: first.body.id },
      data: { dashboard: false },
    }),
  ).rejects.toThrow(/append-only/);
}, 30000);

it('checks ownership, handles joint owners and requires a fresh grant after reacquisition and relinking', async () => {
  const f = await fixture();
  const jointUser = await account('LANDLORD');
  const joint = await prisma.landlord.create({
    data: { name: 'Joint owner', type: 'INDIVIDUAL', userId: jointUser.id },
  });
  await prisma.ownershipShare.create({
    data: {
      propertyId: f.property.id,
      landlordId: joint.id,
      percentage: 50,
      startDate: new Date(date(-4)),
    },
  });
  const input = await f.grantInput();
  await f.post(endpoint, input).expect(201);
  expect(await f.match()).toBeTruthy();
  expect(
    await f.match({ landlordId: joint.id, userId: jointUser.id }),
  ).toBeNull();
  const overlap = await prisma.ownershipShare.create({
    data: {
      propertyId: f.property.id,
      landlordId: f.landlord.id,
      percentage: 1,
      startDate: new Date(date(-2)),
    },
  });
  expect(await f.match()).toBeNull();
  await prisma.ownershipShare.delete({ where: { id: overlap.id } });
  expect(await f.match()).toBeNull();
  await prisma.ownershipShare.update({
    where: { id: f.share.id },
    data: { endDate: new Date(date(-3)) },
  });
  expect(await f.match()).toBeNull();
  const newShare = await prisma.ownershipShare.create({
    data: {
      propertyId: f.property.id,
      landlordId: f.landlord.id,
      percentage: 50,
      startDate: new Date(date(-1)),
    },
  });
  expect(await f.match({ reportStart: date(-1) })).toBeNull();
  await f.post(endpoint, { ...input, reportStart: date(-1) }).expect(409);
  const fresh = await f.grantInput();
  const issued = await f
    .post(endpoint, { ...fresh, reportStart: date(-1) })
    .expect(201);
  expect(await f.match({ reportStart: date(-1) })).toEqual({
    id: issued.body.id,
  });
  const replacement = await account('LANDLORD');
  await prisma.landlord.update({
    where: { id: f.landlord.id },
    data: { userId: replacement.id },
  });
  expect(await f.match({ reportStart: date(-1) })).toBeNull();
  await prisma.landlord.update({
    where: { id: f.landlord.id },
    data: { userId: f.user.id },
  });
  expect(await f.match({ reportStart: date(-1) })).toBeNull();
  // The end date is inclusive, and a newly ended episode no longer authorises a new review.
  await prisma.ownershipShare.update({
    where: { id: newShare.id },
    data: { endDate: new Date(date()) },
  });
  expect(
    (await f.get(endpoint + '/review').query(f.scope)).body.ownershipEndsOn,
  ).toBe(date());
}, 30000);

it('requires independent export permission and rolls back failed audits and concurrent mutations', async () => {
  const f = await fixture();
  const input = await f.grantInput();
  const permissions =
    authorizationService.getUserPermissions.bind(authorizationService);
  const auth = vi.spyOn(
    authorizationService,
    'getUserPermissionsInTransaction',
  );
  auth.mockImplementation(async (_tx, id) => {
    const result = await permissions(id);
    return {
      ...result,
      permissions: result.permissions.filter(
        (value) => value !== Permission.LANDLORD_GRANT_AUTHORISE_EXPORT,
      ),
    };
  });
  try {
    await f.post(endpoint, { ...input, export: true }).expect(403);
  } finally {
    auth.mockRestore();
  }

  const audit = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit offline'));
  try {
    await f.post(endpoint, input).expect(500);
  } finally {
    audit.mockRestore();
  }
  expect(await prisma.landlordFinancialGrant.count({ where: f.scope })).toBe(0);
  const grant = await f.post(endpoint, input).expect(201);
  const path = endpoint + '/' + grant.body.id;
  const failedStop = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit offline'));
  try {
    await f
      .post(path + '/decisions', {
        kind: 'REVOKED',
        reason: 'Verified revocation request',
      })
      .expect(500);
  } finally {
    failedStop.mockRestore();
  }
  expect(await f.match()).toEqual({ id: grant.body.id });
  const changes = await Promise.all([
    f.post(endpoint, { ...input, replacesId: grant.body.id }),
    f.post(endpoint, { ...input, replacesId: grant.body.id }),
  ]);
  expect(changes.map(({ status }) => status).sort()).toEqual([201, 409]);
  const current = changes.find(({ status }) => status === 201)!.body.id;
  const history = await f.get(path + '/events').expect(200);
  expect(
    history.body.events.map((event: { kind: string }) => event.kind).sort(),
  ).toEqual(['ISSUED', 'SUPERSEDED']);
  await f
    .post(endpoint + '/' + current + '/decisions', {
      kind: 'SUSPENDED',
      reason: 'Verification reopened',
    })
    .expect(204);
  expect(await f.match()).toBeNull();
  await f
    .post(endpoint + '/' + current + '/decisions', {
      kind: 'REVOKED',
      reason: 'Review determined revocation',
    })
    .expect(204);
  await f
    .post(endpoint + '/' + current + '/decisions', {
      kind: 'REVOKED',
      reason: 'Review determined revocation',
    })
    .expect(409);
  expect(await f.match()).toBeNull();
}, 30000);
