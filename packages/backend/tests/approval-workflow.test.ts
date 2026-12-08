import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';
import { auditService } from '../src/modules/audit/audit.service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const uid = req.header('x-test-user');
    if (!uid) throw new UnauthorizedError();
    req.user = { id: uid, email: '', supabaseId: uid };
    next();
  },
}));

it('protects evidence and submitted revisions, requires independent decisions and rechecks property scope', async () => {
  await authorizationService.seedRolesAndPermissions();
  const [security] = await prisma.$queryRaw<Array<{ safe: boolean }>>
    `SELECT count(*) = 4 AND bool_and(relrowsecurity) AS safe FROM pg_class
      WHERE relnamespace = 'public'::regnamespace
      AND relname IN ('approval_requests', 'approval_attachments', 'approval_submissions', 'approval_events')`;
  expect(security?.safe).toBe(true);
  const account = async (name: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name } });
    const uid = randomUUID();
    return prisma.user.create({ data: { email: uid + '@example.test', supabaseId: uid, userRoles: { create: { roleId: role.id } } } });
  };
  const [maker, outsider, reviewer, alternate] = await Promise.all([
    account('OPERATIONS_OFFICER'), account('OPERATIONS_OFFICER'), account('ADMIN'), account('ADMIN'),
  ]);
  const [property, unassigned] = await Promise.all(['Scope', 'Outside'].map((name) =>
    prisma.property.create({ data: { name, reference: randomUUID() } })));
  const grant = await prisma.officerScopeGrant.create({ data: {
    userId: maker.id, propertyId: property.id, reason: 'Test exception', expiresAt: new Date(Date.now() + 60000),
  } });
  const api = request(createApp());
  const path = '/v1/api/approvals';
  const post = (url: string, user = maker.id) => api.post(url).set('x-test-user', user);
  const get = (url: string, user = maker.id) => api.get(url).set('x-test-user', user);
  const create = { kind: 'TENANT_ONBOARDING', propertyId: property.id, title: 'First draft', details: 'Original terms' };
  const [tenantCount, leaseCount] = await Promise.all([prisma.tenant.count(), prisma.lease.count()]);
  await api.get(path).expect(401);
  await post(path).send({ ...create, propertyId: unassigned.id }).expect(404);
  await get(path + '?view=inbox').expect(403);
  const archived = await prisma.property.create({ data: { name: 'Archived approval target', reference: randomUUID(), status: 'ARCHIVED' } });
  await post(path, reviewer.id).send({ ...create, propertyId: archived.id }).expect(409);
  const stale = (await post(path, reviewer.id).send({ ...create, propertyId: unassigned.id }).expect(201)).body;
  await prisma.property.update({ where: { id: unassigned.id }, data: { status: 'INACTIVE' } });
  await post(path + '/' + stale.id + '/submit', reviewer.id).send({ version: stale.version }).expect(409);
  const initial = (await post(path).send(create).expect(201)).body as { id: string; version: number };
  const item = path + '/' + initial.id;
  await get(item, outsider.id).expect(404);
  const bytes = Buffer.from('%PDF-1.7\napproval fixture');
  const upload = (version: number, name = 'evidence.pdf') =>
    post(item + '/attachments').query({ version, filename: name }).set('Content-Type', 'application/pdf');
  await upload(initial.version).send(Buffer.from('not a PDF')).expect(415);
  await upload(initial.version, '../evidence.pdf').send(bytes).expect(400);
  const attachment = (await upload(initial.version).send(bytes).expect(201)).body as { id: string; sha256: string };
  expect(attachment.sha256).toMatch(/^[a-f0-9]{64}$/);
  const download = item + '/attachments/' + attachment.id;
  await get(download, outsider.id).expect(404);
  const file = await get(download, reviewer.id).expect(200)
    .expect('Content-Type', /application\/octet-stream/).expect('Cache-Control', 'private, no-store')
    .expect('Content-Disposition', /attachment/);
  expect(file.body).toEqual(bytes);
  await post(item + '/submit').send({ version: initial.version }).expect(409);
  const submitted = (await post(item + '/submit').send({ version: initial.version + 1 }).expect(200)).body as { version: number };
  await upload(submitted.version).send(bytes).expect(409);
  await expect(prisma.approvalAttachment.delete({ where: { id: attachment.id } })).rejects.toThrow();
  await api.delete(download).set('x-test-user', maker.id).query({ version: submitted.version }).expect(409);
  expect((await get(path + '?view=inbox', reviewer.id).expect(200)).body.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: initial.id })]));
  await post(item + '/decision').send({ version: submitted.version, decision: 'APPROVED', comment: 'Unauthorised' }).expect(403);
  const returned = (await post(item + '/decision', reviewer.id).send({ version: submitted.version, decision: 'RETURNED', comment: 'Clarify terms' }).expect(200)).body as { version: number };
  await api.delete(download).set('x-test-user', maker.id).query({ version: returned.version }).expect(404);
  const edited = (await api.patch(item).set('x-test-user', maker.id).send({ title: 'Revised draft', details: 'Revised terms', version: returned.version }).expect(200)).body as { version: number };
  const resubmitted = (await post(item + '/submit').send({ version: edited.version }).expect(200)).body as { version: number };
  const decisions = await Promise.all([reviewer, alternate].map(({ id }) =>
    post(item + '/decision', id).send({ version: resubmitted.version, decision: 'APPROVED', comment: 'Reviewed' })));
  expect(decisions.map(({ status }) => status).sort()).toEqual([200, 409]);
  const result = (await get(item, reviewer.id).expect(200)).body as { submissions: Array<{ revision: number; details: string }>; status: string };
  expect(result.status).toBe('APPROVED');
  expect(result.submissions).toMatchObject([{ revision: 2, details: 'Revised terms' }, { revision: 1, details: 'Original terms' }]);
  expect(await prisma.auditLog.count({ where: { entityId: initial.id, action: 'APPROVAL_APPROVED' } })).toBe(1);

  const self = (await post(path, reviewer.id).send(create).expect(201)).body as { id: string; version: number };
  const selfSubmitted = (await post(path + '/' + self.id + '/submit', reviewer.id).send({ version: self.version }).expect(200)).body as { version: number };
  await post(path + '/' + self.id + '/decision', reviewer.id)
    .send({ version: selfSubmitted.version, decision: 'APPROVED', comment: 'Self approval' }).expect(403);
  await post(path + '/' + self.id + '/decision', alternate.id)
    .send({ version: selfSubmitted.version, decision: 'REJECTED', comment: 'Declined' }).expect(200);
  await prisma.officerScopeGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } });
  await get(item).expect(404);
  await get(download).expect(404);
  await get(download, reviewer.id).expect(200);
  expect(await prisma.tenant.count()).toBe(tenantCount);
  expect(await prisma.lease.count()).toBe(leaseCount);
});

it('applies approved onboarding once and keeps requisitions out of the ledger', async () => {
  await authorizationService.seedRolesAndPermissions();
  const admin = await prisma.role.findUniqueOrThrow({ where: { name: 'ADMIN' } });
  const account = () => {
    const uid = randomUUID();
    return prisma.user.create({ data: { email: uid + '@example.test', supabaseId: uid, userRoles: { create: { roleId: admin.id } } } });
  };
  const [maker, reviewer, property] = await Promise.all([
    account(), account(), prisma.property.create({ data: { name: 'Onboarding', reference: randomUUID() } }),
  ]);
  const api = request(createApp());
  const path = '/v1/api/approvals';
  const post = (url: string, user = maker.id) => api.post(url).set('x-test-user', user);
  const pending = async (user: string) => (await api.get(path + '/pending-count').set('x-test-user', user).expect(200)).body.count as number;
  const [makerBefore, reviewerBefore] = await Promise.all([pending(maker.id), pending(reviewer.id)]);
  const counts = () => Promise.all([prisma.tenant.count(), prisma.landlord.count(), prisma.vendor.count()]);
  const before = await counts();
  const financialCounts = () => Promise.all([prisma.payment.count(), prisma.paymentAllocation.count(), prisma.financialAdjustment.count(), prisma.rentCharge.count()]);
  const financialBefore = await financialCounts();
  const approve = async (kind: string, data: object) => {
    const draft = (await post(path).send({
      propertyId: property.id, kind, title: kind, details: 'Synthetic request', payload: { kind, data },
    }).expect(201)).body as { id: string; version: number };
    const item = path + '/' + draft.id;
    await post(item + '/apply', reviewer.id).send({ version: draft.version }).expect(409);
    const submitted = (await post(item + '/submit').send({ version: draft.version }).expect(200)).body;
    expect(await pending(maker.id)).toBe(makerBefore);
    expect(await pending(reviewer.id)).toBe(reviewerBefore + 1);
    await post(item + '/decision').send({ version: submitted.version, decision: 'APPROVED', comment: 'Own' }).expect(403);
    const approved = (await post(item + '/decision', reviewer.id).send({
      version: submitted.version, decision: 'APPROVED', comment: 'Independently checked',
    }).expect(200)).body as { version: number };
    expect(await pending(reviewer.id)).toBe(reviewerBefore);
    return { draft, approved, item };
  };
  const cases = [
    ['TENANT_ONBOARDING', { firstName: 'Test', lastName: 'Tenant', phoneNumber: '+254701' + String(Date.now()).slice(-6) }],
    ['LANDLORD_ONBOARDING', { type: 'INDIVIDUAL', name: 'Test landlord', identification: randomUUID() }],
    ['VENDOR_ONBOARDING', { type: 'ORGANISATION', displayName: randomUUID() }],
  ] as const;
  for (const [kind, data] of cases) {
    const { draft, approved, item } = await approve(kind, data);
    await post(item + '/apply', maker.id).send({ version: approved.version }).expect(403);
    await post(item + '/apply', reviewer.id).send({ version: approved.version - 1 }).expect(409);
    const results = await Promise.all([0, 1].map(() =>
      post(item + '/apply', reviewer.id).send({ version: approved.version }).expect(200)));
    expect(results[0]!.body.entityId).toBe(results[1]!.body.entityId);
    expect(await prisma.auditLog.count({ where: { entityId: draft.id, action: 'APPROVAL_APPLIED' } })).toBe(1);
  }
  expect(await counts()).toEqual(before.map((count) => count + 1));
  const rollback = await approve('VENDOR_ONBOARDING', { type: 'INDIVIDUAL', displayName: randomUUID() });
  const audit = vi.spyOn(auditService, 'logInTransaction').mockRejectedValueOnce(new Error('Synthetic audit failure'));
  try {
    await post(rollback.item + '/apply', reviewer.id).send({ version: rollback.approved.version }).expect(500);
  } finally { audit.mockRestore(); }
  expect(await prisma.approvalApplication.findUnique({ where: { requestId: rollback.draft.id } })).toBeNull();
  expect(await counts()).toEqual(before.map((count) => count + 1));
  const requisition = await approve('FINANCIAL_REQUISITION', { amountKes: '1250.50', purpose: 'Synthetic supplies' });
  await post(requisition.item + '/apply', reviewer.id).send({ version: requisition.approved.version }).expect(409);
  expect(await prisma.approvalApplication.findUnique({ where: { requestId: requisition.draft.id } })).toBeNull();
  expect(await financialCounts()).toEqual(financialBefore);
  expect(await counts()).toEqual(before.map((count) => count + 1));
});
