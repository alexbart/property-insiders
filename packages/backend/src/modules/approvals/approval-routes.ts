import { createHash } from 'node:crypto';
import { raw, Router, type Request } from 'express';
import { ApprovalRequestKind, ApprovalRequestStatus, type Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { visibleProperties } from '../officer-scope/scope-routes';

import { tenantService } from '../tenants/tenant-service';
import { landlordService } from '../landlords/landlord-service';
import { registerVendor } from '../vendors/vendor-router';
import { approvalPayload } from './approval-payload';

const id = z.string().min(1).max(128);
const version = z.number().int().positive();
const fields = { title: z.string().trim().min(1).max(160), details: z.string().trim().min(1).max(4000) };
const createInput = z.object({ ...fields, propertyId: id, kind: z.nativeEnum(ApprovalRequestKind), payload: approvalPayload.optional() }).strict();
const editInput = z.object({ ...fields, version, payload: approvalPayload.optional() }).strict();
const decisionInput = z.object({
  version, decision: z.enum(['APPROVED', 'REJECTED', 'RETURNED']), comment: z.string().trim().min(1).max(500),
}).strict();
const uploadInput = z.object({
  version: z.coerce.number().int().positive(),
  filename: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._()-]*$/),
}).strict();
const attachmentSelect = {
  id: true, revision: true, filename: true, mime: true, size: true, sha256: true, createdAt: true,
} satisfies Prisma.ApprovalAttachmentSelect;
const requestSelect = {
  id: true, requesterId: true, kind: true, status: true, title: true, revision: true, version: true, updatedAt: true,
  property: { select: { id: true, name: true, reference: true } },
  requester: { select: { fullName: true, email: true } },
} satisfies Prisma.ApprovalRequestSelect;
function checkPayloadKind(kind: ApprovalRequestKind, payload?: { kind: ApprovalRequestKind }): void {
  if (payload && payload.kind !== kind) throw new AppError('INVALID_APPROVAL_PAYLOAD', 'Request type and submitted fields must match', 400);
}

const maxBytes = 2 * 1024 * 1024;
const rawUpload = raw({ type: ['application/pdf', 'image/jpeg', 'image/png'], limit: maxBytes, inflate: false });

type Actor = { userId: string; admin: boolean };
async function actorFor(req: Request): Promise<Actor> {
  const userId = req.user!.id;
  const { roles, permissions } = await authorizationService.getUserPermissions(userId);
  const admin = roles.includes(RoleName.ADMIN) && permissions.includes(Permission.SYSTEM_ADMIN);
  const officer = roles.includes(RoleName.OPERATIONS_OFFICER) && permissions.includes(Permission.OFFICER_APPROVAL_REQUEST);
  if (!admin && !officer) throw new ForbiddenError('Approval workflow access required');
  return { userId, admin };
}

function readable(actor: Actor): Prisma.ApprovalRequestWhereInput {
  return actor.admin ? {} : { requesterId: actor.userId, property: { is: visibleProperties(actor.userId, new Date()) } };
}

async function lockRequest(tx: Prisma.TransactionClient, requestId: string, actor: Actor) {
  const [locked] = await tx.$queryRaw<Array<{ propertyId: string }>>`
    SELECT "propertyId" FROM public.approval_requests WHERE id = ${requestId} FOR UPDATE
  `;
  if (!locked) throw new NotFoundError('Approval request');
  if (!actor.admin) {
    // Share the property and user lock order used to authorise draft creation.
    await tx.$queryRaw`SELECT id FROM public.properties WHERE id = ${locked.propertyId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM public.users WHERE id = ${actor.userId} FOR UPDATE`;
  }
  const row = await tx.approvalRequest.findFirst({ where: { id: requestId, ...readable(actor) } });
  if (!row) throw new NotFoundError('Approval request');
  return row;
}

async function checkApplicationScope(
  tx: Prisma.TransactionClient, row: { propertyId: string; requesterId: string }, actor: Actor,
): Promise<void> {
  const [property] = await tx.$queryRaw<Array<{ status: string }>>`SELECT status::text FROM public.properties WHERE id = ${row.propertyId} FOR UPDATE`;
  await tx.$queryRaw`
    SELECT id FROM public.users WHERE id IN (${actor.userId}, ${row.requesterId}) ORDER BY id FOR UPDATE
  `;
  const users = await tx.user.findMany({
    where: { id: { in: [actor.userId, row.requesterId] }, status: 'ACTIVE' }, select: { id: true },
  });
  const reviewer = await authorizationService.getUserPermissionsInTransaction(tx, actor.userId);
  if (!users.some((user) => user.id === actor.userId) || !reviewer.roles.includes(RoleName.ADMIN) ||
    !reviewer.permissions.includes(Permission.SYSTEM_ADMIN)) throw new ForbiddenError('Administrator access required');

  if (!property || ['ARCHIVED', 'INACTIVE'].includes(property.status)) throw new ConflictError('Property is no longer eligible');
  const maker = await authorizationService.getUserPermissionsInTransaction(tx, row.requesterId);
  const makerAdmin = maker.roles.includes(RoleName.ADMIN) && maker.permissions.includes(Permission.SYSTEM_ADMIN);
  const makerOfficer = maker.roles.includes(RoleName.OPERATIONS_OFFICER) && maker.permissions.includes(Permission.OFFICER_APPROVAL_REQUEST);
  const scopedProperty = makerOfficer && await tx.property.findFirst({
    where: { id: row.propertyId, ...visibleProperties(row.requesterId, new Date()) }, select: { id: true },
  });
  if (!users.some((user) => user.id === row.requesterId) || (!makerAdmin && !scopedProperty)) {
    throw new ConflictError('Requester no longer has approval access to this property');
  }
}

function checkVersion(row: { version: number }, expected: number): void {
  if (row.version !== expected) throw new ConflictError('This request changed. Reload it and try again');
}

function checkDraft(row: { status: ApprovalRequestStatus; requesterId: string }, actor: Actor): void {
  if (row.requesterId !== actor.userId) throw new ForbiddenError('Only the requester can edit this request');
  if (row.status !== ApprovalRequestStatus.DRAFT && row.status !== ApprovalRequestStatus.RETURNED) {
    throw new ConflictError('Only draft or returned requests can be edited');
  }
}

async function event(
  tx: Prisma.TransactionClient, req: Request, row: { id: string; revision: number },
  action: string, comment?: string, metadata?: Record<string, unknown>,
): Promise<void> {
  const actorId = req.user!.id;
  await tx.approvalEvent.create({ data: { requestId: row.id, actorId, revision: row.revision, action, comment: comment ?? null } });
  await auditService.logInTransaction(tx, {
    requestId: req.id, userId: actorId, actorType: ActorType.USER,
    action: 'APPROVAL_' + action, entity: 'ApprovalRequest', entityId: row.id,
    metadata: { revision: row.revision, ...metadata },
  });
}

function matchingFile(mime: string, bytes: Buffer): boolean {
  if (mime === 'application/pdf') return bytes.subarray(0, 5).equals(Buffer.from('%PDF-'));
  if (mime === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (mime === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return false;
}

export const approvalRouter = Router();
approvalRouter.use(asyncHandler(authenticate), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

approvalRouter.get('/', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const { view, after } = z.object({ view: z.enum(['mine', 'inbox', 'history']).default('mine'), after: id.optional() }).strict().parse(req.query);
  if (view !== 'mine' && !actor.admin) throw new ForbiddenError('Administrator access required');
  const rows = await prisma.approvalRequest.findMany({
    where: { ...readable(actor), ...(after ? { id: { lt: after } } : {}),
      ...(view === 'mine' ? { requesterId: actor.userId } : { status: { in: view === 'inbox'
        ? [ApprovalRequestStatus.SUBMITTED]
        : [ApprovalRequestStatus.APPROVED, ApprovalRequestStatus.REJECTED, ApprovalRequestStatus.RETURNED] } }),
    },
    select: requestSelect, orderBy: { id: 'desc' }, take: 51,
  });
  const items = rows.slice(0, 50);
  res.json({ items, next: rows.length > 50 ? items.at(-1)?.id ?? null : null });
}));

approvalRouter.get('/pending-count', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  if (!actor.admin) throw new ForbiddenError('Administrator access required');
  const count = await prisma.approvalRequest.count({
    where: { status: ApprovalRequestStatus.SUBMITTED, requesterId: { not: actor.userId } },
  });
  res.json({ count });
}));

approvalRouter.post('/', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const { payload, ...body } = createInput.parse(req.body);
  checkPayloadKind(body.kind, payload);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM public.properties WHERE id = ${body.propertyId} FOR UPDATE`;
    if (!actor.admin) await tx.$queryRaw`SELECT id FROM public.users WHERE id = ${actor.userId} FOR UPDATE`;
    const property = await tx.property.findFirst({
      where: { id: body.propertyId, ...(actor.admin ? {} : visibleProperties(actor.userId, new Date())) }, select: { id: true, status: true },
    });
    if (!property) throw new NotFoundError('Property');
    if (property.status === 'ARCHIVED' || property.status === 'INACTIVE') throw new ConflictError('Property is unavailable for approval requests');
    const row = await tx.approvalRequest.create({ data: { ...body, ...(payload ? { payload } : {}), requesterId: actor.userId }, select: requestSelect });
    await event(tx, req, row, 'CREATED', undefined, { kind: row.kind, propertyId: body.propertyId });
    return row;
  });
  res.status(201).json(result);
}));

approvalRouter.get('/:id', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const result = await prisma.approvalRequest.findFirst({
    where: { id: id.parse(req.params['id']), ...readable(actor) },
    select: { ...requestSelect, details: true, payload: true, application: true,
      submissions: { orderBy: { revision: 'desc' } },
      attachments: { select: attachmentSelect, orderBy: [{ revision: 'desc' }, { id: 'asc' }] },
      events: { orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], include: { actor: { select: { fullName: true } } } },
    },
  });
  if (!result) throw new NotFoundError('Approval request');
  res.json({ ...result, canEdit: actor.userId === result.requesterId &&
    (result.status === ApprovalRequestStatus.DRAFT || result.status === ApprovalRequestStatus.RETURNED),
  canApply: actor.admin && actor.userId !== result.requesterId && result.status === ApprovalRequestStatus.APPROVED &&
    result.kind !== ApprovalRequestKind.FINANCIAL_REQUISITION && !result.application &&
    Boolean(result.submissions.find((submission) => submission.revision === result.revision)?.payload),
  canReview: actor.admin && actor.userId !== result.requesterId && result.status === ApprovalRequestStatus.SUBMITTED });
}));

approvalRouter.patch('/:id', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const { version: expected, payload, ...changes } = editInput.parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRequest(tx, id.parse(req.params['id']), actor);
    checkDraft(row, actor);
    checkVersion(row, expected);
    checkPayloadKind(row.kind, payload);
    const updated = await tx.approvalRequest.update({
      where: { id: row.id }, data: { ...changes, ...(payload ? { payload } : {}), version: { increment: 1 } }, select: requestSelect,
    });
    await event(tx, req, row, 'DRAFT_UPDATED');
    return updated;
  });
  res.json(result);
}));

approvalRouter.post('/:id/submit', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const body = z.object({ version }).strict().parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRequest(tx, id.parse(req.params['id']), actor);
    checkDraft(row, actor);
    checkVersion(row, body.version);
    await tx.$queryRaw`SELECT id FROM public.properties WHERE id = ${row.propertyId} FOR UPDATE`;
    const property = await tx.property.findUnique({ where: { id: row.propertyId }, select: { status: true } });
    if (!property || property.status === 'ARCHIVED' || property.status === 'INACTIVE') {
      throw new ConflictError('Property is unavailable for approval requests');
    }
    if (row.kind === ApprovalRequestKind.FINANCIAL_REQUISITION && row.payload === null) {
      throw new ConflictError('Add the requisition amount and purpose before submitting');
    }
    await tx.approvalSubmission.create({ data: { requestId: row.id, revision: row.revision, title: row.title, details: row.details,
      ...(row.payload === null ? {} : { payload: approvalPayload.parse(row.payload) }),
    } });
    const updated = await tx.approvalRequest.update({
      where: { id: row.id }, data: { status: ApprovalRequestStatus.SUBMITTED, version: { increment: 1 } }, select: requestSelect,
    });
    await event(tx, req, row, 'SUBMITTED');
    return updated;
  });
  res.json(result);
}));

approvalRouter.post('/:id/decision', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  if (!actor.admin) throw new ForbiddenError('Administrator access required');
  const body = decisionInput.parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRequest(tx, id.parse(req.params['id']), actor);
    if (row.requesterId === actor.userId) throw new ForbiddenError('An independent administrator must decide this request');
    if (row.status !== ApprovalRequestStatus.SUBMITTED) throw new ConflictError('Only submitted requests can be reviewed');
    checkVersion(row, body.version);
    if (body.decision === 'APPROVED' && row.payload !== null) await checkApplicationScope(tx, row, actor);
    const updated = await tx.approvalRequest.update({
      where: { id: row.id }, select: requestSelect,
      data: { status: body.decision, version: { increment: 1 },
        ...(body.decision === 'RETURNED' ? { revision: { increment: 1 } } : {}),
      },
    });
    await event(tx, req, row, body.decision, body.comment);
    return updated;
  });
  res.json(result);
}));

approvalRouter.post('/:id/apply', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  if (!actor.admin) throw new ForbiddenError('Administrator access required');
  const body = z.object({ version }).strict().parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRequest(tx, id.parse(req.params['id']), actor);
    if (actor.userId === row.requesterId) throw new ForbiddenError('An independent administrator must apply this approval');
    await checkApplicationScope(tx, row, actor);
    const applied = await tx.approvalApplication.findUnique({ where: { requestId: row.id } });
    if (applied) return applied;
    if (row.status !== ApprovalRequestStatus.APPROVED) throw new ConflictError('Only approved requests can be applied');
    checkVersion(row, body.version);

    const submission = await tx.approvalSubmission.findUnique({
      where: { requestId_revision: { requestId: row.id, revision: row.revision } },
    });
    if (!submission?.payload) throw new ConflictError('A structured approval is required');
    const payload = approvalPayload.parse(submission.payload);
    checkPayloadKind(row.kind, payload);
    let entity: { id: string };
    switch (payload.kind) {
      case 'TENANT_ONBOARDING':
        entity = await tenantService.createTenantInTransaction(tx, payload.data, req.id ?? '', actor.userId);
        break;
      case 'LANDLORD_ONBOARDING':
        entity = await landlordService.createLandlordInTransaction(tx, payload.data, req.id ?? '', actor.userId);
        break;
      case 'VENDOR_ONBOARDING': {
        const { email, displayName, type } = payload.data;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('approved-vendor-registration'))::text`;
        const duplicate = await tx.vendor.findFirst({
          where: { OR: [
            { type, displayName: { equals: displayName, mode: 'insensitive' } },
            ...(email ? [{ email: { equals: email, mode: 'insensitive' as const } }] : []),
          ] }, select: { id: true },
        });
        if (duplicate) throw new ConflictError('A matching vendor already exists');
        entity = await registerVendor(tx, req, actor.userId, payload.data);
        break;
      }
      case 'FINANCIAL_REQUISITION':
        throw new ConflictError('An approved requisition is already the authorised record');
    }
    const application = await tx.approvalApplication.create({
      data: { requestId: row.id, revision: row.revision, entityId: entity.id },
    });
    await tx.approvalRequest.update({ where: { id: row.id }, data: { version: { increment: 1 } } });
    await event(tx, req, row, 'APPLIED', undefined, { kind: row.kind, entityId: entity.id });
    return application;
  });
  res.json(result);
}));

approvalRouter.post('/:id/attachments', (req, res, next) => {
  rawUpload(req, res, (error?: { status?: number }) => {
    if (error?.status === 413) return next(new AppError('ATTACHMENT_TOO_LARGE', 'Choose a file up to 2 MB', 413));
    if (error?.status === 415) return next(new AppError('UNSUPPORTED_ATTACHMENT_ENCODING', 'Upload the original file', 415));
    next(error);
  });
}, asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const { filename, version: expected } = uploadInput.parse(req.query);
  const mime = (req.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const bytes: unknown = req.body;
  if (!Buffer.isBuffer(bytes) || !matchingFile(mime, bytes)) {
    throw new AppError('INVALID_ATTACHMENT', 'Choose a valid PDF, JPG or PNG', 415);
  }
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRequest(tx, id.parse(req.params['id']), actor);
    checkDraft(row, actor);
    checkVersion(row, expected);
    const count = await tx.approvalAttachment.count({ where: { requestId: row.id, revision: row.revision } });
    if (count >= 4) throw new ConflictError('A revision can contain up to four attachments');
    const attachment = await tx.approvalAttachment.create({
      data: { requestId: row.id, revision: row.revision, filename, mime, contents: bytes, size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') },
      select: attachmentSelect,
    });
    await tx.approvalRequest.update({ where: { id: row.id }, data: { version: { increment: 1 } } });
    await event(tx, req, row, 'ATTACHMENT_ADDED', undefined, { attachmentId: attachment.id, sha256: attachment.sha256 });
    return attachment;
  });
  res.status(201).json(result);
}));

approvalRouter.get('/:id/attachments/:attachmentId', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const row = await prisma.approvalAttachment.findFirst({
    where: { id: id.parse(req.params['attachmentId']), request: { is: { id: id.parse(req.params['id']), ...readable(actor) } } },
    select: { filename: true, contents: true },
  });
  if (!row) throw new NotFoundError('Approval attachment');
  res.attachment(row.filename).type('application/octet-stream').set('X-Content-Type-Options', 'nosniff').send(row.contents);
}));

approvalRouter.delete('/:id/attachments/:attachmentId', asyncHandler(async (req, res) => {
  const actor = await actorFor(req);
  const { version: expected } = z.object({ version: z.coerce.number().int().positive() }).strict().parse(req.query);
  await prisma.$transaction(async (tx) => {
    const row = await lockRequest(tx, id.parse(req.params['id']), actor);
    checkDraft(row, actor);
    checkVersion(row, expected);
    const attachmentId = id.parse(req.params['attachmentId']);
    const deleted = await tx.approvalAttachment.deleteMany({ where: { id: attachmentId, requestId: row.id, revision: row.revision } });
    if (!deleted.count) throw new NotFoundError('Draft attachment');
    await tx.approvalRequest.update({ where: { id: row.id }, data: { version: { increment: 1 } } });
    await event(tx, req, row, 'ATTACHMENT_REMOVED', undefined, { attachmentId });
  });
  res.status(204).end();
}));
