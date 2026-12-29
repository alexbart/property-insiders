import { createHash, randomUUID } from 'node:crypto';
import { raw, Router, type Request } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { authenticate } from '@middleware/authenticate';
import { hasLocalCookie, selfHosted } from '../auth/self-hosted';
import { asyncHandler } from '@middleware/async-handler';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { registerSigningRoutes, signingEnabled } from './signing-routes';

type Tx = Prisma.TransactionClient;
type Kind = 'TENANT' | 'LANDLORD';
const id = z.string().trim().min(1).max(128);
const phrase = z.string().trim().min(1).max(160);
const date = z.string().date();
const kind = z.enum(['TENANT', 'LANDLORD']);
const versionInput = z.object({ kind, title: phrase, version: phrase, approvalReference: phrase }).strict();
const assignmentInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('TENANT'), versionId: id, leaseId: id, effectiveOn: date }).strict(),
  z.object({ kind: z.literal('LANDLORD'), versionId: id, ownershipId: id, contractReference: phrase, effectiveOn: date }).strict(),
]);
const enabled = () => process.env['AGREEMENT_ACKNOWLEDGEMENTS_ENABLED'] === 'true';
const today = () => Prisma.sql`(now() AT TIME ZONE 'Africa/Nairobi')::date`;
const unavailable = () => new NotFoundError('Agreement');
const portalRoles = [RoleName.TENANT, RoleName.LANDLORD];

async function staff(req: Request) {
  const access = await authorizationService.getUserPermissions(req.user!.id);
  if (!access.roles.includes(RoleName.ADMIN) || !access.permissions.includes(Permission.SYSTEM_ADMIN)) {
    throw new ForbiddenError('Agreement administration requires administrator access');
  }
}
async function audit(tx: Tx, req: Request, action: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await auditService.logInTransaction(tx, {
    requestId: req.id, userId: req.user!.id, actorType: ActorType.USER,
    entity: 'PortalAgreement', entityId, action: 'AGREEMENT_' + action, metadata,
  });
}

type Assignment = { id: string; versionId: string; kind: Kind; title: string; version: string; sha256: string;
  relationship: string; acknowledgedAt: Date | null };
type RegisterAssignment = Assignment & { effectiveOn: string };
const eligibility = Prisma.sql`
  FROM agreement_assignments a
  JOIN agreement_versions v ON v.id = a.version_id
  JOIN users recipient ON recipient.id = a.user_id
  LEFT JOIN leases le ON le.id = a.lease_id
  LEFT JOIN tenants te ON te.id = le.tenant_id
  LEFT JOIN ownership_shares os ON os.id = a.ownership_id
  LEFT JOIN landlords lo ON lo.id = os.landlord_id
  LEFT JOIN properties p ON p.id = os.property_id
  LEFT JOIN agreement_acknowledgements ack ON ack.assignment_id = a.id
`;
function portalWhere(userId: string, roles: RoleName[]) {
  return Prisma.sql`
    WHERE a.user_id = ${userId} AND a.superseded_at IS NULL AND a.effective_on <= ${today()}
    AND recipient.status = 'ACTIVE' AND recipient.supabase_id = a.identity_id
    AND v.published_at IS NOT NULL AND v.withdrawn_at IS NULL
    AND ((${roles.includes(RoleName.TENANT)} AND v.kind = 'TENANT' AND te.user_id = ${userId}
      AND te.maintenance_binding_revision = a.binding_revision AND te.status = 'ACTIVE'
      AND le.status IN ('ACTIVE', 'SCHEDULED') AND (le.end_date IS NULL OR le.end_date >= ${today()}))
    OR (${roles.includes(RoleName.LANDLORD)} AND v.kind = 'LANDLORD' AND lo.user_id = ${userId}
      AND lo.financial_identity_revision = a.binding_revision AND lo.status = 'ACTIVE'
      AND os.start_date::date <= ${today()} AND (os.end_date IS NULL OR os.end_date::date > ${today()})))
  `;
}
const projection = Prisma.sql`SELECT a.id, v.id AS "versionId", v.kind, v.title, v.version, v.sha256,
  coalesce(le.reference, p.reference || ' · ' || a.contract_reference) AS relationship,
  ack.acknowledged_at AS "acknowledgedAt"`;

export const agreements = Router();
agreements.use(asyncHandler(authenticate), (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

agreements.get('/status', asyncHandler(async (req, res) => {
  const pending = enabled() && await hasPending(req);
  res.json({ enabled: enabled(), pending, ...(enabled() && signingEnabled() ? { signingEnabled: true } : {}) });
}));
agreements.use((_req, _res, next) => next(enabled() ? undefined : unavailable()));

registerSigningRoutes(agreements, {
  staff, audit,
  async eligible(tx, assignmentId, userId, roles) {
    const [link] = await tx.$queryRaw<Array<{ leaseId: string | null; ownershipId: string | null }>>`SELECT
      a.lease_id AS "leaseId", a.ownership_id AS "ownershipId" FROM agreement_assignments a
      JOIN agreement_versions v ON v.id = a.version_id JOIN users u ON u.id = a.user_id
      WHERE a.id = ${assignmentId} AND a.user_id = ${userId} FOR SHARE OF a, v, u`;
    if (!link) return false;
    if (link.leaseId) {
      await tx.$queryRaw`SELECT le.id FROM leases le JOIN tenants te ON te.id = le.tenant_id WHERE le.id = ${link.leaseId} FOR SHARE OF le, te`;
    } else {
      await tx.$queryRaw`SELECT os.id FROM ownership_shares os JOIN landlords lo ON lo.id = os.landlord_id WHERE os.id = ${link.ownershipId} FOR SHARE OF os, lo`;
    }
    const [record] = await tx.$queryRaw<Assignment[]>`${projection} ${eligibility} ${portalWhere(userId, roles)} AND a.id = ${assignmentId}`;
    return Boolean(record);
  },
});

async function hasPending(req: Request) {
  const userId = req.user!.id;
  const { roles } = await authorizationService.getUserPermissions(userId);
  if (roles.includes(RoleName.ADMIN) || !portalRoles.some((role) => roles.includes(role))) return false;
  const [result] = await prisma.$queryRaw<Array<{ pending: boolean }>>`
    SELECT EXISTS (SELECT 1 ${eligibility} ${portalWhere(userId, roles)} AND ack.assignment_id IS NULL) AS pending
  `;
  return Boolean(result?.pending);
}
export const requireAgreementAcknowledgement = asyncHandler(async (req, res, next) => {
  if (!enabled()) return next();
  if (selfHosted() ? !hasLocalCookie(req) : !req.headers.authorization?.startsWith('Bearer ')) return next();
  // Existing authentication remains the source of the verified identity.
  await authenticate(req, res, () => {});
  if (await hasPending(req)) throw new AppError('AGREEMENT_ACKNOWLEDGEMENT_REQUIRED', 'Review your assigned agreements before continuing', 403);
  next();
});

agreements.get('/', asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const { roles } = await authorizationService.getUserPermissions(userId);
  const after = id.optional().parse(req.query['after']);
  const rows = await prisma.$queryRaw<Assignment[]>`${projection} ${eligibility} ${portalWhere(userId, roles)}
    AND a.id > ${after ?? ''} ORDER BY a.id LIMIT 51`;
  res.json({ items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]?.id : null });
}));

agreements.get('/:id/document', asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const { roles } = await authorizationService.getUserPermissions(userId);
  const assignment = id.parse(req.params['id']);
  const [row] = await prisma.$queryRaw<Array<{ pdf: Buffer }>>`SELECT v.pdf
    ${eligibility} ${portalWhere(userId, roles)} AND a.id = ${assignment}`;
  if (!row) throw unavailable();
  res.attachment('agreement.pdf').type('application/pdf').set('X-Content-Type-Options', 'nosniff').send(row.pdf);
}));

agreements.post('/:id/acknowledge', asyncHandler(async (req, res) => {
  const userId = req.user!.id;
  const assignment = id.parse(req.params['id']);
  const body = z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/), read: z.literal(true) }).strict().parse(req.body);
  await prisma.$transaction(async (tx) => {
    const [link] = await tx.$queryRaw<Array<{ lease_id: string | null; ownership_id: string | null; version_id: string }>>`
      SELECT lease_id, ownership_id, version_id FROM agreement_assignments WHERE id = ${assignment} AND user_id = ${userId} FOR UPDATE
    `;
    if (!link) throw unavailable();
    await tx.$queryRaw`SELECT id FROM agreement_versions WHERE id = ${link.version_id} FOR SHARE`;
    if (link.lease_id) {
      await tx.$queryRaw`SELECT le.id FROM leases le JOIN tenants te ON te.id = le.tenant_id WHERE le.id = ${link.lease_id} FOR SHARE OF le, te`;
    } else {
      await tx.$queryRaw`SELECT os.id FROM ownership_shares os JOIN landlords lo ON lo.id = os.landlord_id WHERE os.id = ${link.ownership_id} FOR SHARE OF os, lo`;
    }
    const [user] = await tx.$queryRaw<Array<{ status: string }>>`SELECT status::text FROM users WHERE id = ${userId} FOR SHARE`;
    const { roles } = await authorizationService.getUserPermissionsInTransaction(tx, userId);
    const [record] = await tx.$queryRaw<Assignment[]>`${projection} ${eligibility} ${portalWhere(userId, roles)} AND a.id = ${assignment}`;
    if (user?.status !== 'ACTIVE' || !record) throw unavailable();
    if (record.sha256 !== body.sha256) throw new ConflictError('Agreement version changed. Open the current document.');
    if (record.acknowledgedAt) return;
    await tx.$executeRaw`INSERT INTO agreement_acknowledgements(assignment_id,user_id,version_id,sha256)
      VALUES (${assignment},${userId},${record.versionId},${record.sha256})`;
    await audit(tx, req, 'ACKNOWLEDGED', assignment, { versionId: record.versionId, sha256: record.sha256 });
  });
  res.status(204).end();
}));

agreements.get('/admin/versions', asyncHandler(async (req, res) => {
  await staff(req);
  const after = id.optional().parse(req.query['after']);
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id, kind, title, version, approval_reference AS "approvalReference", sha256,
    published_at AS "publishedAt", withdrawn_at AS "withdrawnAt" FROM agreement_versions
    WHERE id > ${after ?? ''} ORDER BY id LIMIT 51`;
  res.json({ items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]?.id : null });
}));
agreements.post('/admin/versions', asyncHandler(async (req, _res, next) => { await staff(req); next(); }),
  raw({ type: 'application/pdf', limit: '2mb', inflate: false }),
  asyncHandler(async (req, res) => {
    const input = versionInput.parse(req.query);
    if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new AppError('INVALID_AGREEMENT_DOCUMENT', 'Upload a PDF of up to 2 MB', 415);
    }
    const pdf: Buffer = req.body;
    const sha = createHash('sha256').update(pdf).digest('hex');
    const key = randomUUID();
    await prisma.$transaction(async (tx) => {
      const created = await tx.$executeRaw`INSERT INTO agreement_versions(id,kind,title,version,approval_reference,sha256,pdf)
        VALUES(${key},${input.kind},${input.title},${input.version},${input.approvalReference},${sha},${pdf})
        ON CONFLICT(kind,version) DO NOTHING`;
      if (!created) throw new ConflictError('That agreement version already exists');
      await audit(tx, req, 'DRAFT_CREATED', key, { kind: input.kind, sha256: sha });
    });
    res.status(201).json({ id: key, sha256: sha });
  }),
);
agreements.get('/admin/versions/:id/document', asyncHandler(async (req, res) => {
  await staff(req);
  const key = id.parse(req.params['id']);
  const [document] = await prisma.$queryRaw<Array<{ pdf: Buffer }>>`SELECT pdf FROM agreement_versions WHERE id = ${key}`;
  if (!document) throw unavailable();
  res.attachment('agreement.pdf').type('application/pdf').set('X-Content-Type-Options', 'nosniff').send(document.pdf);
}));
agreements.post('/admin/versions/:id/publish', asyncHandler(async (req, res) => {
  await staff(req);
  const key = id.parse(req.params['id']);
  const { scanReference } = z.object({ scanReference: phrase }).strict().parse(req.body);
  await prisma.$transaction(async (tx) => {
    if (!await tx.$executeRaw`UPDATE agreement_versions SET published_at = now(), scan_reference = ${scanReference}
      WHERE id = ${key} AND published_at IS NULL`) throw new ConflictError('A draft version is required');
    await audit(tx, req, 'PUBLISHED', key, { scanReference });
  });
  res.status(204).end();
}));
agreements.post('/admin/versions/:id/withdraw', asyncHandler(async (req, res) => {
  await staff(req);
  const key = id.parse(req.params['id']);
  const { reason } = z.object({ reason: phrase }).strict().parse(req.body);
  await prisma.$transaction(async (tx) => {
    if (!await tx.$executeRaw`UPDATE agreement_versions SET withdrawn_at = now()
      WHERE id = ${key} AND published_at IS NOT NULL AND withdrawn_at IS NULL`) throw new ConflictError('An active published version is required');
    await audit(tx, req, 'WITHDRAWN', key, { reason });
  });
  res.status(204).end();
}));

agreements.get('/admin/assignments', asyncHandler(async (req, res) => {
  await staff(req);
  const after = id.optional().parse(req.query['after']);
  const rows = await prisma.$queryRaw<RegisterAssignment[]>`${projection},
    to_char(a.effective_on, 'YYYY-MM-DD') AS "effectiveOn" ${eligibility}
    WHERE a.id > ${after ?? ''} ORDER BY a.id LIMIT 51`;
  res.json({ items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]?.id : null });
}));
agreements.get('/admin/assignments/:id/document', asyncHandler(async (req, res) => {
  await staff(req);
  const assignment = id.parse(req.params['id']);
  const [document] = await prisma.$queryRaw<Array<{ pdf: Buffer }>>`SELECT v.pdf FROM agreement_assignments a
    JOIN agreement_versions v ON v.id = a.version_id WHERE a.id = ${assignment}`;
  if (!document) throw unavailable();
  res.type('application/pdf').set({
    'Content-Disposition': 'inline; filename="agreement.pdf"',
    'X-Content-Type-Options': 'nosniff',
  }).send(document.pdf);
}));
agreements.post('/admin/assignments', asyncHandler(async (req, res) => {
  await staff(req);
  const input = assignmentInput.parse(req.body);
  const leaseId = input.kind === 'TENANT' ? input.leaseId : null;
  const ownershipId = input.kind === 'LANDLORD' ? input.ownershipId : null;
  const contract = input.kind === 'LANDLORD' ? input.contractReference : null;
  const key = randomUUID();
  await prisma.$transaction(async (tx) => {
    // Serialize replacement only against the exact relationship.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${leaseId ?? ownershipId!}))::text`;
    const [version] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM agreement_versions
      WHERE id = ${input.versionId} AND kind = ${input.kind} AND published_at IS NOT NULL AND withdrawn_at IS NULL FOR SHARE`;
    if (!version) throw unavailable();
    type Binding = { user_id: string; revision: number; identity_id: string };
    const [subject] = leaseId
      ? await tx.$queryRaw<Binding[]>`SELECT te.user_id, te.maintenance_binding_revision AS revision, u.supabase_id AS identity_id
          FROM leases le JOIN tenants te ON te.id = le.tenant_id JOIN users u ON u.id = te.user_id
          WHERE le.id = ${leaseId} AND le.status IN ('ACTIVE','SCHEDULED') AND te.status = 'ACTIVE' AND u.status = 'ACTIVE'
          AND (le.end_date IS NULL OR le.end_date >= ${input.effectiveOn}::date) FOR SHARE OF le, te, u`
      : await tx.$queryRaw<Binding[]>`SELECT lo.user_id, lo.financial_identity_revision AS revision, u.supabase_id AS identity_id
          FROM ownership_shares os JOIN landlords lo ON lo.id = os.landlord_id JOIN users u ON u.id = lo.user_id
          WHERE os.id = ${ownershipId} AND lo.status = 'ACTIVE' AND u.status = 'ACTIVE'
          AND os.start_date::date <= ${input.effectiveOn}::date
          AND (os.end_date IS NULL OR os.end_date::date > ${input.effectiveOn}::date) FOR SHARE OF os, lo, u`;
    if (!subject) throw new ConflictError('An eligible linked agreement recipient is required');
    const access = await authorizationService.getUserPermissionsInTransaction(tx, subject.user_id);
    if (!access.roles.includes(input.kind === 'TENANT' ? RoleName.TENANT : RoleName.LANDLORD)) {
      throw new ConflictError('The linked account does not have the applicable portal role');
    }
    const [prior] = await tx.$queryRaw<Array<{ id: string; version_id: string; user_id: string; binding_revision: number; identity_id: string }>>`SELECT id,version_id,user_id,binding_revision,identity_id FROM agreement_assignments
      WHERE superseded_at IS NULL AND (lease_id = ${leaseId} OR (ownership_id = ${ownershipId} AND contract_reference = ${contract})) FOR UPDATE`;
    if (prior?.version_id === input.versionId && prior.user_id === subject.user_id && prior.binding_revision === subject.revision && prior.identity_id === subject.identity_id) {
      throw new ConflictError('This agreement version is already assigned to that account');
    }
    if (prior) {
      const [isFuture] = await tx.$queryRaw<Array<{ future: boolean }>>`SELECT ${input.effectiveOn}::date > ${today()} AS future`;
      if (isFuture?.future) throw new ConflictError('Schedule a future replacement when its effective date arrives');
      await tx.$executeRaw`UPDATE agreement_assignments SET superseded_at = now() WHERE id = ${prior.id}`;
      await audit(tx, req, 'SUPERSEDED', prior.id, { replacementId: key });
    }
    await tx.$executeRaw`INSERT INTO agreement_assignments(id,version_id,lease_id,ownership_id,contract_reference,user_id,binding_revision,identity_id,effective_on)
      VALUES(${key},${input.versionId},${leaseId},${ownershipId},${contract},${subject.user_id},${subject.revision},${subject.identity_id},${input.effectiveOn}::date)`;
    await audit(tx, req, 'ASSIGNED', key, { versionId: input.versionId, kind: input.kind });
  });
  res.status(201).json({ id: key });
}));
