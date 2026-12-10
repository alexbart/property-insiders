import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { PDFDocument } from 'pdf-lib';
import { afterEach, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { nairobiDate } from '../src/lib/yearly-reference';
import { UnauthorizedError } from '../src/middleware/error-handler';
import { authorizationService } from '../src/security/authorization-service';
import { auditService } from '../src/modules/audit/audit.service';

vi.mock('@middleware/authenticate', () => ({
  authenticate: async (req: Request, _res: Response, next: NextFunction) => {
    const id = req.header('x-test-user');
    if (!id) throw new UnauthorizedError();
    req.user = { id, email: '', supabaseId: id };
    next();
  },
}));

afterEach(() => vi.unstubAllEnvs());

it('pins the exact PDF, gates only applicable portal users, and preserves acknowledgements through replacement', async () => {
  vi.stubEnv('AGREEMENT_ACKNOWLEDGEMENTS_ENABLED', 'true');
  await authorizationService.seedRolesAndPermissions();
  async function account(role: string) {
    const uid = randomUUID();
    const assignment = await prisma.role.findUniqueOrThrow({ where: { name: role } });
    return prisma.user.create({ data: { email: uid + '@example.test', supabaseId: uid, status: 'ACTIVE', userRoles: { create: { roleId: assignment.id } } } });
  }
  const [staff, tenantUser, landlordUser, stranger] = await Promise.all([account('ADMIN'), account('TENANT'), account('LANDLORD'), account('TENANT')]);
  const property = await prisma.property.create({ data: { name: 'Agreement fixture', reference: randomUUID() } });
  const unit = await prisma.unit.create({ data: { reference: randomUUID(), propertyId: property.id, unitType: 'BEDSITTER', monthlyRent: 1000 } });
  const tenant = await prisma.tenant.create({ data: { reference: randomUUID(), firstName: 'Test', lastName: 'Tenant', userId: tenantUser.id, phoneNumber: '+254700123456' } });
  const landlord = await prisma.landlord.create({ data: { type: 'INDIVIDUAL', name: 'Test owner', userId: landlordUser.id } });
  const effectiveOn = nairobiDate();
  const lease = await prisma.lease.create({ data: {
    reference: randomUUID(), tenantId: tenant.id, unitId: unit.id, startDate: new Date(effectiveOn),
    leaseType: 'PERIODIC', status: 'ACTIVE', activatedAt: new Date(), monthlyRent: 1000, depositAmount: 1000, rentDueDay: 1,
  } });
  const share = await prisma.ownershipShare.create({ data: {
    propertyId: property.id, landlordId: landlord.id, percentage: 100, startDate: new Date(effectiveOn),
  } });
  const api = request(createApp());
  const base = '/v1/api/agreements';
  const headers = (user: { id: string }) => ({ 'x-test-user': user.id, authorization: 'Bearer synthetic' });
  const get = (path: string, user: { id: string }) => api.get(path).set(headers(user));
  const post = (path: string, user = staff) => api.post(path).set(headers(user));
  const document = Buffer.from('%PDF-1.7\nsynthetic contract\n%%EOF');
  const draft = async (kind: string) => (await post(base + '/admin/versions')
    .query({ kind, title: 'Synthetic agreement', version: randomUUID(), approvalReference: 'Legal review fixture' })
    .set('Content-Type', 'application/pdf').send(document).expect(201)).body as { id: string; sha256: string };
  const publish = async (id: string) => post(base + '/admin/versions/' + id + '/publish').send({ scanReference: 'Synthetic scan record' }).expect(204);
  const tenantVersion = await draft('TENANT');
  const landlordVersion = await draft('LANDLORD');
  await post(base + '/admin/assignments').send({ kind: 'TENANT', versionId: tenantVersion.id, leaseId: lease.id, effectiveOn }).expect(404);
  await publish(tenantVersion.id);
  await publish(landlordVersion.id);
  const assignTenant = async (versionId: string) => (await post(base + '/admin/assignments')
    .send({ kind: 'TENANT', versionId, leaseId: lease.id, effectiveOn }).expect(201)).body.id as string;
  const tenantAssignment = await assignTenant(tenantVersion.id);
  const landlordAssignment = (await post(base + '/admin/assignments')
    .send({ kind: 'LANDLORD', versionId: landlordVersion.id, ownershipId: share.id, contractReference: 'UAT-MANAGEMENT', effectiveOn }).expect(201)).body.id as string;
  const pendingRegister = (await get(base + '/admin/assignments', staff).expect(200)).body;
  expect(pendingRegister.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: tenantAssignment, effectiveOn, acknowledgedAt: null }),
    expect.objectContaining({ id: landlordAssignment, effectiveOn, acknowledgedAt: null }),
  ]));
  await get(base + '/admin/assignments', tenantUser).expect(403);
  const adminPreview = base + '/admin/assignments/' + tenantAssignment + '/document';
  await get(adminPreview, tenantUser).expect(403);
  await get(adminPreview, staff).expect(200).expect('Content-Type', /application\/pdf/)
    .expect('Content-Disposition', /inline/).expect('Cache-Control', 'private, no-store');
  expect((await get(base + '/status', tenantUser).expect(200)).body.pending).toBe(true);
  expect((await get(base + '/status', landlordUser).expect(200)).body.pending).toBe(true);
  expect((await get(base + '/status', stranger).expect(200)).body.pending).toBe(false);
  expect((await get('/v1/api/tenants/me', tenantUser).expect(403)).body.error.code).toBe('AGREEMENT_ACKNOWLEDGEMENT_REQUIRED');
  const tenantDoc = base + '/' + tenantAssignment + '/document';
  await get(tenantDoc, stranger).expect(404);
  await get(base + '/' + landlordAssignment + '/document', tenantUser).expect(404);
  const file = await get(tenantDoc, tenantUser).buffer(true).parse((response, callback) => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('end', () => callback(null, Buffer.concat(chunks)));
    response.on('error', callback);
  }).expect(200).expect('Cache-Control', 'private, no-store').expect('Content-Disposition', /attachment/);
  expect((file.body as Buffer)).toEqual(document);
  const acknowledge = (id: string, user: typeof tenantUser, sha256: string) =>
    post(base + '/' + id + '/acknowledge', user).send({ read: true, sha256 });
  await acknowledge(tenantAssignment, tenantUser, '0'.repeat(64)).expect(409);
  const log = vi.spyOn(auditService, 'logInTransaction').mockRejectedValueOnce(new Error('audit unavailable'));
  try { await acknowledge(tenantAssignment, tenantUser, tenantVersion.sha256).expect(500); }
  finally { log.mockRestore(); }
  expect(await prisma.portalAgreementAcknowledgement.count({ where: { assignmentId: tenantAssignment } })).toBe(0);
  await Promise.all([1, 2].map(() => acknowledge(tenantAssignment, tenantUser, tenantVersion.sha256).expect(204)));
  await acknowledge(landlordAssignment, landlordUser, landlordVersion.sha256).expect(204);
  const acknowledgedRegister = (await get(base + '/admin/assignments', staff).expect(200)).body;
  for (const assignmentId of [tenantAssignment, landlordAssignment]) {
    const acknowledgement = await prisma.portalAgreementAcknowledgement.findUniqueOrThrow({ where: { assignmentId } });
    expect(acknowledgedRegister.items).toContainEqual(expect.objectContaining({
      id: assignmentId, effectiveOn, acknowledgedAt: acknowledgement.acknowledgedAt.toISOString(),
    }));
  }
  expect(await prisma.auditLog.count({ where: { action: 'AGREEMENT_ACKNOWLEDGED', entityId: tenantAssignment } })).toBe(1);
  expect((await get(base + '/status', tenantUser).expect(200)).body.pending).toBe(false);
  await get('/v1/api/tenants/me', tenantUser).expect(200);

  vi.stubEnv('AGREEMENT_SIGNING_UAT_ENABLED', 'true');
  vi.stubEnv('AGREEMENT_SIGNING_UAT_RELEASE_ENABLED', 'false');
  vi.stubEnv('AGREEMENT_SIGNING_UAT_MD_USER_ID', staff.id);
  const signing = base + '/signing';
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const pdfBytes = Buffer.from(await pdf.save());
  const prepare = async (kind: string, assignmentId: string) => {
    const version = (await post(base + '/admin/versions').query({ kind, title: 'Synthetic signing test',
      version: randomUUID(), approvalReference: 'UAT signing review' })
      .set('Content-Type', 'application/pdf').send(pdfBytes).expect(201)).body.id as string;
    await publish(version);
    const packet = (await post(signing + '/drafts').send({ assignmentId, versionId: version }).expect(201)).body.id as string;
    const prepared = await prisma.portalAgreementSigningRequest.findUniqueOrThrow({ where: { id: packet } });
    expect((await PDFDocument.load(prepared.documentPdf)).getPageCount()).toBe(2);
    return { packet, hash: prepared.documentHash };
  };
  const tenantSigning = await prepare('TENANT', tenantAssignment);
  const landlordSigning = await prepare('LANDLORD', landlordAssignment);
  expect((await get(signing + '?scope=admin', staff).expect(200)).body.items).toHaveLength(2);
  expect((await get(signing, tenantUser).expect(200)).body.items).toEqual([]);
  const release = ({ packet, hash }: typeof tenantSigning) =>
    post(signing + '/' + packet + '/release').send({ approved: true, sha256: hash });
  await release(tenantSigning).expect(403);
  await get(signing + '/' + tenantSigning.packet + '/document', tenantUser).expect(404);
  const asset = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  await api.put(signing + '/assets/STAMP').set(headers(tenantUser)).send({ png: asset }).expect(403);
  await api.put(signing + '/assets/STAMP').set(headers(staff)).send({ png: asset }).expect(204);
  await api.put(signing + '/assets/SIGNATURE').set(headers(staff)).send({ png: asset }).expect(204);
  vi.stubEnv('AGREEMENT_SIGNING_UAT_RELEASE_ENABLED', 'true');
  const sign = ({ packet, hash }: typeof tenantSigning, user: { id: string }, useAssets = false) =>
    post(signing + '/' + packet + '/sign', user).send({ consent: true, sha256: hash,
      ...(useAssets ? { useStoredSignature: true, applyStamp: true } : { strokes: [[[0.1, 0.2], [0.7, 0.8]]] }) });
  for (const [prepared, counterparty] of [[tenantSigning, tenantUser], [landlordSigning, landlordUser]] as const) {
    await release(prepared).expect(204);
    await get(signing + '/' + prepared.packet + '/document', counterparty).expect(200);
    await get(signing + '/' + prepared.packet + '/document', stranger).expect(404);
    await sign(prepared, staff, true).expect(409);
    await sign({ ...prepared, hash: '0'.repeat(64) }, counterparty).expect(409);
    await sign(prepared, counterparty, true).expect(403);
    await Promise.all([1, 2].map(() => sign(prepared, counterparty).expect(204)));
    await sign(prepared, staff, true).expect(204);
    const finished = await prisma.portalAgreementSigningRequest.findUniqueOrThrow({ where: { id: prepared.packet } });
    expect(finished.completedHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await PDFDocument.load(finished.completedPdf!)).getPageCount()).toBe(2);
    expect(await prisma.portalAgreementSigningMark.count({ where: { requestId: prepared.packet } })).toBe(2);
    await get(signing + '/' + prepared.packet + '/document?copy=signed', counterparty).expect(200);
  }
  vi.stubEnv('AGREEMENT_SIGNING_UAT_ENABLED', 'false');

  const next = await draft('TENANT');
  await publish(next.id);
  const replacement = await assignTenant(next.id);
  await get(tenantDoc, tenantUser).expect(404);
  expect(await prisma.portalAgreementAcknowledgement.count({ where: { assignmentId: tenantAssignment } })).toBe(1);
  expect((await get(base + '/status', tenantUser).expect(200)).body.pending).toBe(true);
  await post(base + '/admin/versions/' + next.id + '/withdraw').send({ reason: 'Synthetic withdrawal' }).expect(204);
  await acknowledge(replacement, tenantUser, next.sha256).expect(404);
  expect((await get(base + '/status', tenantUser).expect(200)).body.pending).toBe(false);
  await prisma.landlord.update({ where: { id: landlord.id }, data: { userId: null } });
  await get(base + '/' + landlordAssignment + '/document', landlordUser).expect(404);
  await expect(prisma.portalAgreementAcknowledgement.delete({ where: { assignmentId: tenantAssignment } })).rejects.toThrow();
  vi.stubEnv('AGREEMENT_ACKNOWLEDGEMENTS_ENABLED', 'false');
  expect((await get(base + '/status', tenantUser).expect(200)).body).toEqual({ enabled: false, pending: false });
  await get(base + '/admin/versions', staff).expect(404);
});
