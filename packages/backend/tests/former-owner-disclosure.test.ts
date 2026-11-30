import { createHash, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { parse } from 'csv-parse/sync';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { auditService } from '../src/modules/audit/audit.service';
import {
  allocate,
  capturePayment,
  confirmPayment,
  lockRentLease,
  postLockedRent,
  transact,
} from '../src/modules/finance/finance-posting';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, supabaseId: id, email: '' };
    next();
  },
}));
beforeEach(() =>
  vi.stubEnv('FORMER_OWNER_DISCLOSURE_ENCRYPTION_KEY', '5a'.repeat(32)),
);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const base = '/v1/api/admin/former-owner-disclosures';
const day = (offset: number) =>
  nairobiDate(new Date(Date.now() + offset * 86400000));
async function account(name: string) {
  const role = await prisma.role.upsert({
    where: { name },
    create: { name },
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
async function fixture(type: 'INDIVIDUAL' | 'CORPORATE' = 'INDIVIDUAL') {
  const staff = await account('ADMIN');
  const checker = await account('ADMIN');
  const owner = await account('LANDLORD');
  const landlord = await prisma.landlord.create({
    data: { name: 'Former owner', userId: owner.id, type },
  });
  const property = await prisma.property.create({
    data: { reference: randomUUID(), name: '=Archived, "Property"\nCape' },
  });
  const share = await prisma.ownershipShare.create({
    data: {
      propertyId: property.id,
      landlordId: landlord.id,
      percentage: 50,
      startDate: new Date(day(-20)),
      endDate: new Date(day(-5)),
    },
  });
  const joint = await prisma.landlord.create({
    data: { name: 'Joint owner', type: 'INDIVIDUAL' },
  });
  await prisma.ownershipShare.create({
    data: {
      propertyId: property.id,
      landlordId: joint.id,
      percentage: 50,
      startDate: new Date(day(-20)),
    },
  });
  const app = createApp();
  const send = (path: string, value: object, actor = staff.id) =>
    request(app).post(path).set('x-test-user', actor).send(value);
  const get = (path: string, actor = staff.id) =>
    request(app).get(path).set('x-test-user', actor);
  const scope = {
    landlordId: landlord.id,
    propertyId: property.id,
    requesterEvidence: 'Verified archived identity',
    ownershipEvidence: 'Verified historical property register',
    purpose: 'Former owner reconciliation request',
    recipientId: 'verified-recipient',
    recipientEvidence: 'Private identity review reference',
    startDate: day(-15),
    endDate: day(-6),
    recordedThrough: new Date().toISOString(),
    fields: ['RENT_BILLED', 'RENT_OUTSTANDING'],
  };
  async function posted(
    propertyId = property.id,
    period = day(-12),
    unresolved = false,
  ) {
    const unit = await prisma.unit.create({
      data: {
        propertyId,
        reference: randomUUID(),
        unitType: 'ONE_BEDROOM',
        monthlyRent: '100.00',
      },
    });
    const tenant = await prisma.tenant.create({
      data: {
        firstName: 'PRIVATE TENANT',
        lastName: 'Contact',
        reference: randomUUID(),
        phoneNumber: '+254700000123',
      },
    });
    const lease = await prisma.lease.create({
      data: {
        reference: randomUUID(),
        unitId: unit.id,
        tenantId: tenant.id,
        status: 'ACTIVE',
        leaseType: 'PERIODIC',
        startDate: new Date(day(-60)),
        activatedAt: new Date(day(-60)),
        monthlyRent: '100.00',
        depositAmount: '0',
        rentDueDay: 1,
      },
    });
    const charge = await transact(async (tx) => {
      await tx.$executeRaw`ALTER TABLE rent_charges DISABLE TRIGGER rent_charges_effective_date`;
      const clock = {
        effectiveDate: new Date(unresolved ? day(-10) : period),
        recordedAt: new Date(period + 'T10:15:00Z'),
      };
      const item = await postLockedRent(
        tx,
        clock,
        await lockRentLease(tx, lease.id),
        {
          leaseId: lease.id,
          amountMinor: 10000n,
          periodStart: period,
          periodEnd: period,
          dueDate: period,
        },
        { id: staff.id, requestId: randomUUID() },
      );
      await tx.$executeRaw`ALTER TABLE rent_charges ENABLE TRIGGER rent_charges_effective_date`;
      return item;
    });
    return { charge, unit };
  }
  return {
    staff,
    checker,
    owner,
    landlord,
    share,
    property,
    send,
    get,
    scope,
    posted,
  };
}

it('binds the exact CSV and recipient, separates release, download and delivery, and preserves holds', async () => {
  const f = await fixture();
  const { charge } = await f.posted();
  await f.posted(f.property.id, day(-19));
  const actor = { id: f.staff.id, requestId: randomUUID() };
  const payment = await capturePayment(
    {
      method: 'CASH',
      amountMinor: 5000n,
      transactionAt: new Date(Date.now() - 3600000),
    },
    actor,
  );
  await confirmPayment(payment.id, {
    id: f.checker.id,
    requestId: randomUUID(),
  });
  await allocate(payment.id, { rentChargeId: charge.id }, 5000n, actor);
  f.scope.recordedThrough = new Date().toISOString();
  const before = await prisma.landlordFinancialGrant.count();
  const created = await f.send(base, f.scope).expect(201);
  const path = base + '/' + created.body.id;
  const prepared = await f.send(path + '/prepare', {}).expect(200);
  expect(prepared.body.report.amounts).toEqual({
    RENT_BILLED: '100.00',
    RENT_OUTSTANDING: '100.00',
  });
  const sha256 = prepared.body.sha256 as string;
  const content = (
    await f.get(path + '/review-artifact', f.checker.id).expect(200)
  ).body.preview as string;
  expect(createHash('sha256').update(content).digest('hex')).toBe(sha256);
  const data = Object.fromEntries(parse<string[]>(content));
  expect(data.Property).toBe("'" + f.property.name);
  expect(data.RENT_BILLED).toBe('100.00');
  expect(content).not.toMatch(/PRIVATE TENANT|payer|penalty|unitId|leaseId/);
  const stored = await prisma.formerOwnerArtifact.findUniqueOrThrow({
    where: { caseId: created.body.id },
  });
  expect(Buffer.from(stored.encrypted).includes(Buffer.from(content))).toBe(
    false,
  );
  await f
    .send(path + '/decision', {
      decision: 'APPROVED',
      sha256,
      reason: 'Independently confirmed scope',
    })
    .expect(403);
  await f
    .send(
      path + '/decision',
      {
        decision: 'APPROVED',
        sha256: '0'.repeat(64),
        reason: 'Wrong artifact test',
      },
      f.checker.id,
    )
    .expect(409);
  await f
    .send(
      path + '/decision',
      { decision: 'APPROVED', sha256, reason: 'Independently confirmed scope' },
      f.checker.id,
    )
    .expect(204);
  const handoff = {
    sha256,
    recipientId: f.scope.recipientId,
    recipientEvidence: 'Reconfirmed recipient before delivery',
  };
  await f.send(path + '/release', handoff).expect(403);
  vi.stubEnv('FORMER_OWNER_DISCLOSURE_RELEASE_ENABLED', 'true');
  vi.stubEnv('NODE_ENV', 'production');
  await f.send(path + '/release', handoff).expect(403);
  vi.stubEnv('NODE_ENV', 'test');
  await f
    .send(path + '/release', { ...handoff, recipientId: 'wrong-recipient' })
    .expect(409);
  const attempts = await Promise.all([
    f.send(path + '/release', handoff),
    f.send(path + '/release', handoff),
  ]);
  expect(attempts.map((result) => result.status)).toEqual([204, 204]);
  await f.send(path + '/delivery', handoff).expect(409);
  const fail = vi
    .spyOn(auditService, 'logInTransaction')
    .mockRejectedValueOnce(new Error('Audit unavailable'));
  try {
    const result = await f.send(path + '/download', handoff).expect(500);
    expect(result.headers['content-disposition']).toBeUndefined();
  } finally {
    fail.mockRestore();
  }
  expect((await f.get(path).expect(200)).body.state).toBe('RELEASE_AUTHORISED');
  const downloaded = await f
    .send(path + '/download', handoff)
    .expect(200)
    .expect('Cache-Control', 'private, no-store');
  expect(downloaded.text).toBe(content);
  expect((await f.get(path).expect(200)).body.state).toBe('ARTIFACT_ACCESSED');
  await f.send(path + '/delivery', handoff).expect(204);
  await f
    .send(path + '/retention', {
      kind: 'LEGAL_HOLD_PLACED',
      reason: 'Pending independent preservation review',
    })
    .expect(204);
  await f
    .send(path + '/retention', {
      kind: 'DELETION_REQUESTED',
      reason: 'Deletion forbidden while provisional',
    })
    .expect(403);
  const summary = (await f.get(path).expect(200)).body;
  expect(summary).toMatchObject({
    state: 'DELIVERY_CONFIRMED',
    legalHold: true,
    policy: { deletionApproved: false },
  });
  expect(
    summary.events.filter(
      (event: { kind: string }) => event.kind === 'RELEASE_AUTHORISED',
    ),
  ).toHaveLength(1);
  expect(await prisma.landlordFinancialGrant.count()).toBe(before);
  for (const actor of [
    f.owner,
    await account('TENANT'),
    await account('PROPERTY_MANAGER'),
  ]) {
    await f.get(path, actor.id).expect(403);
    await f.send(path + '/download', handoff, actor.id).expect(403);
  }
}, 30000);

it('requires an ended coherent episode, supports cancellation and blocks new disputes after approval', async () => {
  const f = await fixture('CORPORATE');
  await f.send(base, f.scope).expect(400);
  const scope = {
    ...f.scope,
    corporateAuthority: 'Reviewed corporate representative authority',
  };
  await f.send(base, { ...scope, startDate: day(-22) }).expect(400);
  await prisma.ownershipShare.update({
    where: { id: f.share.id },
    data: { endDate: null },
  });
  await f.send(base, scope).expect(400);
  await prisma.ownershipShare.update({
    where: { id: f.share.id },
    data: { endDate: new Date(day(-5)) },
  });
  const cancelled = await f.send(base, scope).expect(201);
  await f
    .send(base + '/' + cancelled.body.id + '/cancel', {
      reason: 'Requester withdrew the original version',
    })
    .expect(204);
  await f.send(base + '/' + cancelled.body.id + '/prepare', {}).expect(409);
  const { charge } = await f.posted();
  const rejected = await f.send(base, scope).expect(201);
  const rejectedPath = base + '/' + rejected.body.id;
  const draft = await f.send(rejectedPath + '/prepare', {}).expect(200);
  await f
    .send(
      rejectedPath + '/decision',
      {
        decision: 'REJECTED',
        sha256: draft.body.sha256,
        reason: 'Independent reviewer rejected the requested use',
      },
      f.checker.id,
    )
    .expect(204);
  vi.stubEnv('FORMER_OWNER_DISCLOSURE_RELEASE_ENABLED', 'true');
  await f
    .send(rejectedPath + '/release', {
      sha256: draft.body.sha256,
      recipientId: scope.recipientId,
      recipientEvidence: 'Recipient checked for rejected case',
    })
    .expect(409);
  const created = await f
    .send(base, { ...scope, supersedesId: cancelled.body.id })
    .expect(201);
  const path = base + '/' + created.body.id;
  const prepared = await f.send(path + '/prepare', {}).expect(200);
  await f.get(path + '/review-artifact', f.checker.id).expect(200);
  const sha256 = prepared.body.sha256 as string;
  await f
    .send(
      path + '/decision',
      {
        decision: 'APPROVED',
        sha256,
        reason: 'Period and recipient independently approved',
      },
      f.checker.id,
    )
    .expect(204);
  const dispute = await f
    .send('/v1/api/finance/attribution/charges/' + charge.id + '/reviews', {
      priorReviewId: null,
      decision: 'DISPUTED',
      periodStart: day(-12),
      periodEnd: day(-12),
      reason: 'Later conflicting historical evidence',
      evidenceReference: 'Later incident record',
    })
    .expect(201);
  vi.stubEnv('FORMER_OWNER_DISCLOSURE_RELEASE_ENABLED', 'true');
  await f
    .send(path + '/release', {
      sha256,
      recipientId: scope.recipientId,
      recipientEvidence: 'Recipient subsequently rechecked',
    })
    .expect(409);
  expect((await f.get(path).expect(200)).body.state).toBe('APPROVED');
  // Restore this isolated fixture so its intentionally unresolved state cannot affect unrelated cases.
  const approved = await f
    .send('/v1/api/finance/attribution/charges/' + charge.id + '/reviews', {
      priorReviewId: dispute.body.id,
      decision: 'VERIFIED',
      periodStart: day(-12),
      periodEnd: day(-12),
      reason: 'Independent records resolve the ambiguity',
      evidenceReference: 'Historical registry reference',
      propertyId: f.property.id,
      unitId: charge.billedUnitId,
      buildingId: null,
    })
    .expect(201);
  await f
    .send(
      '/v1/api/admin/landlord-disclosure/attribution/' + approved.body.id,
      {
        evidenceProvenance: 'Verified independent archived registry',
        justification: 'Conflicting historical evidence resolved',
      },
      f.checker.id,
    )
    .expect(201);
}, 30000);
