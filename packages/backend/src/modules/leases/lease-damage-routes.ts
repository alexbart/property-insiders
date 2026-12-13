import type { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import sharp from 'sharp';
import { z } from 'zod';
import { formatEat, renderPrintableDocument } from '@lib/printable-document';
import { prisma } from '@lib/prisma';
import { authorizePermission, authorizeRole } from '@middleware/authorize';
import { asyncHandler } from '@middleware/async-handler';
import { ForbiddenError, NotFoundError, ValidationError } from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from '../audit/audit.service';
import { ActorType } from '../audit/audit.types';
import { id } from './lease-schemas';

const pageSize = 20;
const projection = { id: true, reference: true, description: true, recorder: true, recordedAt: true } satisfies Prisma.LeaseDamageReportSelect;
const form = z.object({
  description: z.string().trim().min(3).max(2000),
  photo: z.string().min(4).max(900000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

async function access(tx: Prisma.TransactionClient, req: Request, write = false) {
  const actor = req.user!;
  const leaseId = id.parse(req.params['id']);
  if (write) await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
  const user = await tx.user.findFirst({
    where: { id: actor.id, supabaseId: actor.supabaseId, status: 'ACTIVE' },
    select: { id: true, fullName: true },
  });
  const grants = await authorizationService.getUserPermissionsInTransaction(tx, actor.id);
  const admin = grants.roles.includes(RoleName.ADMIN);
  const tenant = grants.roles.includes(RoleName.TENANT);
  if (!user || !grants.permissions.includes(Permission.LEASE_READ) ||
      (write ? !admin || !grants.permissions.includes(Permission.LEASE_UPDATE) : !admin && !tenant)) {
    throw new ForbiddenError();
  }
  const lease = await tx.lease.findFirst({
    where: {
      id: leaseId,
      status: { in: ['ACTIVE', 'EXPIRED', 'TERMINATED'] },
      ...(!admin && { tenant: { userId: user.id } }),
    },
    select: { id: true, reference: true },
  });
  if (!lease) throw new NotFoundError('Lease');
  return { leaseId, leaseReference: lease.reference, user };
}

export const leaseDamageRouter = Router({ mergeParams: true });
leaseDamageRouter.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

leaseDamageRouter.get('/', asyncHandler(async (req, res) => {
  const page = z.coerce.number().int().min(1).max(1000).default(1).parse(req.query['page']);
  const data = await prisma.$transaction(async (tx) => {
    const { leaseId } = await access(tx, req);
    const rows = await tx.leaseDamageReport.findMany({
      where: { leaseId },
      select: projection,
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    });
    return { reports: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
  });
  res.json(data);
}));

leaseDamageRouter.get('/:reportId/photo', asyncHandler(async (req, res) => {
  const reportId = z.string().uuid().parse(req.params['reportId']);
  const row = await prisma.$transaction(async (tx) => {
    const { leaseId } = await access(tx, req);
    return tx.leaseDamageReport.findFirst({
      where: { id: reportId, leaseId }, select: { photo: true },
    });
  });
  if (!row) throw new NotFoundError('Damage report photo');
  res.type('jpeg').send(row.photo);
}));

leaseDamageRouter.get('/:reportId/pdf', asyncHandler(async (req, res) => {
  const reportId = z.string().uuid().parse(req.params['reportId']);
  const { leaseReference, report } = await prisma.$transaction(async (tx) => {
    const { leaseId, leaseReference } = await access(tx, req);
    const report = await tx.leaseDamageReport.findFirst({
      where: { id: reportId, leaseId },
      select: { ...projection, photo: true },
    });
    if (!report) throw new NotFoundError('Damage report');
    return { leaseReference, report };
  });
  const pdf = await renderPrintableDocument('Damage report', [
    ['Report reference', report.reference],
    ['Lease', leaseReference],
    ['Recorded by', report.recorder],
    ['Recorded at', formatEat(report.recordedAt)],
    ['Damage description', report.description],
  ], Buffer.from(report.photo));
  res.attachment(report.reference + '.pdf').type('pdf').send(pdf);
}));

leaseDamageRouter.post('/',
  asyncHandler(authorizeRole(RoleName.ADMIN)),
  asyncHandler(authorizePermission(Permission.LEASE_READ, Permission.LEASE_UPDATE)),
  asyncHandler(async (req, res) => {
  const input = form.parse(req.body);
  let photo: Buffer;
  try {
    const image = sharp(Buffer.from(input.photo, 'base64'), { limitInputPixels: 20_000_000 });
    const { format } = await image.metadata();
    if (!format || !['jpeg', 'png', 'webp'].includes(format)) throw new Error('Unsupported format');
    photo = await image.rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  } catch {
    throw new ValidationError('Choose a readable JPEG, PNG, or WebP photo.');
  }
  if (photo.length > 700000) throw new ValidationError('Choose a smaller photo.');
  const report = await prisma.$transaction(async (tx) => {
    const { leaseId, leaseReference, user } = await access(tx, req, true);
    await tx.$queryRaw`SELECT id FROM leases WHERE id = ${leaseId} FOR UPDATE`;
    const previous = await tx.leaseDamageReport.findFirst({
      where: { leaseId }, orderBy: { sequence: 'desc' }, select: { sequence: true },
    });
    const sequence = (previous?.sequence ?? 0) + 1;
    const reference = leaseReference + '-DMG-' + String(sequence).padStart(3, '0');
    const created = await tx.leaseDamageReport.create({
      data: { leaseId, sequence, reference, description: input.description, photo, recordedBy: user.id, recorder: user.fullName?.trim() || 'Administrator' },
      select: projection,
    });
    await auditService.logInTransaction(tx, {
      requestId: req.id, userId: user.id, actorType: ActorType.USER, entity: 'LeaseDamageReport',
      entityId: created.id, action: 'LEASE_DAMAGE_REPORT_RECORDED', newValues: { leaseId, reference },
    });
    return created;
  }, { timeout: 15000, isolationLevel: 'ReadCommitted' });
  res.status(201).json(report);
}));
