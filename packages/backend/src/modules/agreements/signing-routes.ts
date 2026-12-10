import { randomUUID } from 'node:crypto';
import type { Request, Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { ConflictError, ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { completeSigningPdf, documentHash, prepareSigningPdf, readPng, strokesInput, type Mark } from './signing-pdf';

type Tx = Prisma.TransactionClient;
type Kind = 'TENANT' | 'LANDLORD';
type Packet = {
  id: string; kind: Kind; title: string; version: string; relationship: string;
  assignmentId: string; versionId: string; counterpartyId: string; agencyId: string; agencyIdentity: string;
  documentHash: string; releasedAt: Date | null; completedAt: Date | null; completedHash: string | null;
  counterpartySignedAt: Date | null; agencySignedAt: Date | null;
};
type Access = Awaited<ReturnType<typeof authorizationService.getUserPermissions>>;
const id = z.string().trim().min(1).max(128);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const png = z.string().max(266668).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const path = '/signing';
const unavailable = () => new NotFoundError('UAT signing request');
export const signingEnabled = () => process.env['AGREEMENT_SIGNING_UAT_ENABLED'] === 'true';
const releaseEnabled = () => process.env['AGREEMENT_SIGNING_UAT_RELEASE_ENABLED'] === 'true';
const mdId = () => process.env['AGREEMENT_SIGNING_UAT_MD_USER_ID']?.trim();
const isAdmin = (access: Access) => access.roles.includes(RoleName.ADMIN) && access.permissions.includes(Permission.SYSTEM_ADMIN);
const selectPackets = Prisma.sql`
  SELECT s.id, v.kind, v.title, v.version, s.assignment_id AS "assignmentId", s.version_id AS "versionId",
    a.user_id AS "counterpartyId", s.agency_user_id AS "agencyId", s.agency_identity_id AS "agencyIdentity",
    s.document_hash AS "documentHash", s.released_at AS "releasedAt", s.completed_at AS "completedAt",
    s.completed_hash AS "completedHash", coalesce(le.reference, p.reference || ' · ' || a.contract_reference) AS relationship,
    party.signed_at AS "counterpartySignedAt", agency.signed_at AS "agencySignedAt"
  FROM agreement_signing_requests s
  JOIN agreement_versions v ON v.id = s.version_id
  JOIN agreement_assignments a ON a.id = s.assignment_id
  LEFT JOIN leases le ON le.id = a.lease_id
  LEFT JOIN ownership_shares os ON os.id = a.ownership_id
  LEFT JOIN properties p ON p.id = os.property_id
  LEFT JOIN agreement_signing_marks party ON party.request_id = s.id AND party.signer_role = 'COUNTERPARTY'
  LEFT JOIN agreement_signing_marks agency ON agency.request_id = s.id AND agency.signer_role = 'AGENCY'`;

type Bindings = {
  staff: (req: Request) => Promise<void>;
  audit: (tx: Tx, req: Request, action: string, entityId: string, metadata?: Record<string, unknown>) => Promise<void>;
  eligible: (tx: Tx, assignmentId: string, userId: string, roles: RoleName[]) => Promise<boolean>;
};

async function identity(tx: Tx, userId: string) {
  const [record] = await tx.$queryRaw<Array<{ identity: string }>>`
    SELECT supabase_id::text AS identity FROM users
    WHERE id = ${userId} AND status = 'ACTIVE' AND supabase_id IS NOT NULL FOR SHARE`;
  return record?.identity;
}

async function agencyIdentity(tx: Tx, userId: string, access: Access) {
  if (userId !== mdId() || !isAdmin(access)) return;
  return identity(tx, userId);
}

async function getPacket(tx: Tx, packetId: string, lock: boolean = false) {
  if (lock) await tx.$queryRaw`SELECT id FROM agreement_signing_requests WHERE id = ${packetId} FOR UPDATE`;
  const [packet] = await tx.$queryRaw<Packet[]>`${selectPackets} WHERE s.id = ${packetId}`;
  if (!packet) throw unavailable();
  return packet;
}

async function getSigner(tx: Tx, binding: Bindings, packet: Packet, userId: string, access: Access) {
  if (!packet.releasedAt) return;
  if (userId === packet.agencyId && await agencyIdentity(tx, userId, access) === packet.agencyIdentity) return 'AGENCY';
  if (userId === packet.counterpartyId && await binding.eligible(tx, packet.assignmentId, userId, access.roles)) return 'COUNTERPARTY';
  return undefined;
}

function safePacket(packet: Packet, signer?: 'COUNTERPARTY' | 'AGENCY', admin: boolean = false) {
  const { agencyIdentity: _identity, agencyId, counterpartyId, ...summary } = packet;
  return {
    ...summary, signer, ...(admin ? { agencyId, counterpartyId } : {}),
    canSign: releaseEnabled() && !packet.completedAt && (signer === 'COUNTERPARTY' && !packet.counterpartySignedAt
      || signer === 'AGENCY' && Boolean(packet.counterpartySignedAt)),
  };
}

export function registerSigningRoutes(router: Router, binding: Bindings) {
  router.use(path, (_req, _res, next) => next(signingEnabled() ? undefined : unavailable()));
  router.get(path, asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const access = await authorizationService.getUserPermissions(userId);
    const admin = isAdmin(access);
    const onlyMine = req.query['scope'] !== 'admin';
    if (!onlyMine) await binding.staff(req);
    const after = id.optional().parse(req.query['after']);
    const result = await prisma.$transaction(async tx => {
      const agency = await agencyIdentity(tx, userId, access);
      const visibility = onlyMine ? Prisma.sql`s.released_at IS NOT NULL AND
        (a.user_id = ${userId} OR (s.agency_user_id = ${userId} AND s.agency_identity_id = ${agency ?? ''}))` : Prisma.sql`TRUE`;
      const rows = await tx.$queryRaw<Packet[]>`${selectPackets} WHERE ${visibility} AND s.id > ${after ?? ''} ORDER BY s.id LIMIT 51`;
      const items = [];
      for (const packet of rows.slice(0, 50)) {
        const signer = await getSigner(tx, binding, packet, userId, access);
        if (signer || !onlyMine && admin) items.push(safePacket(packet, signer, !onlyMine && admin));
      }
      const assets = agency ? await tx.$queryRaw<Array<{ type: string }>>`
        SELECT asset_type AS type FROM agreement_agency_assets WHERE user_id = ${userId} AND identity_id = ${agency}` : [];
      return { items, next: rows.length > 50 ? rows[49]?.id : null, agency: Boolean(agency), assets: assets.map(asset => asset.type),
        releaseEnabled: releaseEnabled(), agencyConfigured: Boolean(mdId()) };
    });
    res.json(result);
  }));

  router.post(path + '/drafts', asyncHandler(async (req, res) => {
    await binding.staff(req);
    const { assignmentId, versionId } = z.object({ assignmentId: id, versionId: id }).strict().parse(req.body);
    const agency = mdId();
    if (!agency) throw new ConflictError('Configure the MD account for UAT signing first');
    const key = randomUUID();
    await prisma.$transaction(async tx => {
      const [link] = await tx.$queryRaw<Array<{ userId: string; kind: Kind }>>`
        SELECT a.user_id AS "userId", v.kind FROM agreement_assignments a
        JOIN agreement_versions v ON v.id = a.version_id WHERE a.id = ${assignmentId} FOR SHARE OF a, v`;
      if (!link || link.userId === agency) throw new ConflictError('Exactly two separate eligible signing accounts are required');
      const counterpartyAccess = await authorizationService.getUserPermissionsInTransaction(tx, link.userId);
      if (!await binding.eligible(tx, assignmentId, link.userId, counterpartyAccess.roles)) throw unavailable();
      const access = await authorizationService.getUserPermissionsInTransaction(tx, agency);
      const agencyIdentityId = await agencyIdentity(tx, agency, access);
      if (!agencyIdentityId) throw new ConflictError('The configured MD needs an active, linked administrator account');
      const [source] = await tx.$queryRaw<Array<{ pdf: Buffer }>>`SELECT pdf FROM agreement_versions
        WHERE id = ${versionId} AND kind = ${link.kind} AND published_at IS NOT NULL AND withdrawn_at IS NULL FOR SHARE`;
      if (!source) throw new ConflictError('Choose an approved, published PDF version for this agreement type');
      const prepared = await prepareSigningPdf(source.pdf, link.kind);
      if (prepared.length > 2500000) throw new ConflictError('The prepared document exceeds the signing size limit');
      const sha = documentHash(prepared);
      const changed = await tx.$executeRaw`
        INSERT INTO agreement_signing_requests (id, assignment_id, version_id, document_hash, document_pdf, agency_user_id, agency_identity_id)
        VALUES (${key}, ${assignmentId}, ${versionId}, ${sha}, ${prepared}, ${agency}, ${agencyIdentityId})
        ON CONFLICT (assignment_id, version_id) DO NOTHING`;
      if (!changed) throw new ConflictError('A signing draft already exists for this version and assignment');
      await binding.audit(tx, req, 'SIGNING_DRAFT_CREATED', key, { assignmentId, versionId, documentHash: sha });
    });
    res.status(201).json({ id: key });
  }));

  router.put(path + '/assets/:type', asyncHandler(async (req, res) => {
    const type = z.enum(['STAMP', 'SIGNATURE']).parse(req.params['type']);
    const userId = req.user!.id;
    await prisma.$transaction(async tx => {
      const access = await authorizationService.getUserPermissionsInTransaction(tx, userId);
      const bindingId = await agencyIdentity(tx, userId, access);
      if (!bindingId) throw new ForbiddenError('Only the designated MD can manage signing assets');
      const bytes = await readPng(z.object({ png }).strict().parse(req.body).png);
      await tx.$executeRaw`INSERT INTO agreement_agency_assets(user_id, identity_id, asset_type, png)
        VALUES (${userId}, ${bindingId}, ${type}, ${bytes})
        ON CONFLICT (user_id, identity_id, asset_type) DO UPDATE SET png = EXCLUDED.png`;
      await binding.audit(tx, req, 'AGENCY_ASSET_UPDATED', userId, { type, assetHash: documentHash(bytes) });
    });
    res.status(204).end();
  }));

  router.get(path + '/:id/document', asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const key = id.parse(req.params['id']);
    const complete = req.query['copy'] === 'signed';
    const access = await authorizationService.getUserPermissions(userId);
    const bytes = await prisma.$transaction(async tx => {
      const packet = await getPacket(tx, key);
      if (!isAdmin(access) && !await getSigner(tx, binding, packet, userId, access)) throw unavailable();
      const [row] = await tx.$queryRaw<Array<{ pdf: Buffer | null }>>`
        SELECT CASE WHEN ${complete} THEN completed_pdf ELSE document_pdf END AS pdf FROM agreement_signing_requests WHERE id = ${key}`;
      if (!row?.pdf) throw unavailable();
      return row.pdf;
    });
    res.attachment(complete ? 'uat-agreement-signed.pdf' : 'uat-agreement-for-review.pdf')
      .type('application/pdf').set('X-Content-Type-Options', 'nosniff').send(bytes);
  }));

  router.post(path + '/:id/release', asyncHandler(async (req, res) => {
    await binding.staff(req);
    if (!releaseEnabled()) throw new ForbiddenError('UAT signing is in review-only mode');
    const key = id.parse(req.params['id']);
    const { sha256 } = z.object({ sha256: hash, approved: z.literal(true) }).strict().parse(req.body);
    await prisma.$transaction(async tx => {
      const packet = await getPacket(tx, key, true);
      if (packet.documentHash !== sha256) throw new ConflictError('Download the current reviewed PDF and try again');
      if (packet.releasedAt) return;
      const counterpartyAccess = await authorizationService.getUserPermissionsInTransaction(tx, packet.counterpartyId);
      const agencyAccess = await authorizationService.getUserPermissionsInTransaction(tx, packet.agencyId);
      if (!await binding.eligible(tx, packet.assignmentId, packet.counterpartyId, counterpartyAccess.roles)
        || await agencyIdentity(tx, packet.agencyId, agencyAccess) !== packet.agencyIdentity) throw unavailable();
      const [version] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM agreement_versions WHERE id = ${packet.versionId} AND withdrawn_at IS NULL FOR SHARE`;
      if (!version) throw unavailable();
      await tx.$executeRaw`UPDATE agreement_signing_requests SET released_at = now() WHERE id = ${key}`;
      await binding.audit(tx, req, 'SIGNING_RELEASED', key, { documentHash: sha256 });
    });
    res.status(204).end();
  }));

  const signInput = z.object({
    sha256: hash, consent: z.literal(true), strokes: strokesInput.optional(),
    useStoredSignature: z.boolean().default(false), applyStamp: z.boolean().default(false),
  }).strict().refine(input => Boolean(input.strokes) !== input.useStoredSignature, 'Choose exactly one signature method');

  router.post(path + '/:id/sign', asyncHandler(async (req, res) => {
    if (!releaseEnabled()) throw new ForbiddenError('UAT signing is in review-only mode');
    const userId = req.user!.id;
    const key = id.parse(req.params['id']);
    const input = signInput.parse(req.body);
    await prisma.$transaction(async tx => {
      const packet = await getPacket(tx, key, true);
      const access = await authorizationService.getUserPermissionsInTransaction(tx, userId);
      const signer = await getSigner(tx, binding, packet, userId, access);
      if (!signer) throw unavailable();
      if (input.sha256 !== packet.documentHash) throw new ConflictError('Open the current agreement PDF before signing');
      if (signer === 'COUNTERPARTY' && packet.counterpartySignedAt || signer === 'AGENCY' && packet.agencySignedAt) return;
      if (signer === 'COUNTERPARTY' && (input.useStoredSignature || input.applyStamp)) {
        throw new ForbiddenError('Agency signing assets are restricted to the designated MD');
      }
      if (signer === 'AGENCY' && !packet.counterpartySignedAt) throw new ConflictError('The other party must sign first');
      const counterpartyAccess = await authorizationService.getUserPermissionsInTransaction(tx, packet.counterpartyId);
      if (!await binding.eligible(tx, packet.assignmentId, packet.counterpartyId, counterpartyAccess.roles)) throw unavailable();
      const [version] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM agreement_versions WHERE id = ${packet.versionId} AND withdrawn_at IS NULL FOR SHARE`;
      if (!version) throw unavailable();

      const assets = signer === 'AGENCY' && (input.useStoredSignature || input.applyStamp)
        ? await tx.$queryRaw<Array<{ type: string; png: Buffer }>>`SELECT asset_type AS type, png
            FROM agreement_agency_assets WHERE user_id = ${userId} AND identity_id = ${packet.agencyIdentity} FOR SHARE` : [];
      const signaturePng = input.useStoredSignature ? assets.find(asset => asset.type === 'SIGNATURE')?.png : undefined;
      const stampPng = input.applyStamp ? assets.find(asset => asset.type === 'STAMP')?.png : undefined;
      if (input.useStoredSignature && !signaturePng || input.applyStamp && !stampPng) {
        throw new ConflictError('Upload the selected agency asset before signing');
      }
      const mark: Mark = { strokes: input.strokes ?? null, signaturePng: signaturePng ?? null, stampPng: stampPng ?? null, signedAt: new Date() };
      await tx.$executeRaw`INSERT INTO agreement_signing_marks(request_id, signer_role, user_id, document_hash, strokes, signature_png, stamp_png, signed_at)
        VALUES (${key}, ${signer}, ${userId}, ${input.sha256}, ${input.strokes ? JSON.stringify(input.strokes) : null}::jsonb,
          ${mark.signaturePng}, ${mark.stampPng}, ${mark.signedAt})`;
      await binding.audit(tx, req, 'SIGNED_UAT', key, { signer, signedAt: mark.signedAt.toISOString(), documentHash: input.sha256 });
      if (signer === 'AGENCY') {
        const [party] = await tx.$queryRaw<Mark[]>`SELECT strokes, signature_png AS "signaturePng", stamp_png AS "stampPng",
          signed_at AS "signedAt" FROM agreement_signing_marks WHERE request_id = ${key} AND signer_role = 'COUNTERPARTY'`;
        const [document] = await tx.$queryRaw<Array<{ pdf: Buffer }>>`SELECT document_pdf AS pdf FROM agreement_signing_requests WHERE id = ${key}`;
        if (!party || !document) throw unavailable();
        const finished = await completeSigningPdf(document.pdf, input.sha256, party, mark);
        const finishedHash = documentHash(finished);
        await tx.$executeRaw`UPDATE agreement_signing_requests SET completed_at = ${mark.signedAt}, completed_pdf = ${finished},
          completed_hash = ${finishedHash} WHERE id = ${key}`;
        await binding.audit(tx, req, 'SIGNING_COMPLETED', key, { documentHash: input.sha256, completedHash: finishedHash });
      }
    }, { timeout: 15000 });
    res.status(204).end();
  }));
}
