import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { formatEat, renderPrintableDocument } from '@lib/printable-document';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@middleware/error-handler';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import { auditService } from './audit/audit.service';
import { ActorType } from './audit/audit.types';

type Tx = Prisma.TransactionClient;
const submit = z
  .object({ leaseId: z.string().min(1).max(100), moveOutOn: z.string().date() })
  .strict();
const decision = z
  .object({
    status: z.enum(['ACCEPTED', 'REJECTED']),
    message: z.string().trim().min(1).max(1000),
  })
  .strict();
const page = z
  .object({ page: z.coerce.number().int().min(1).max(10000).default(1) })
  .strict();
const select = {
  id: true,
  leaseId: true,
  lease: { select: { reference: true } },
  submittedAt: true,
  receivedOn: true,
  earliestMoveOutOn: true,
  moveOutOn: true,
  status: true,
  decidedAt: true,
  message: true,
} satisfies Prisma.TenantNoticeSelect;

export function noticeDates(now: Date) {
  const received = new Date(nairobiDate(now) + 'T00:00:00.000Z');
  const earliest = new Date(received);
  earliest.setUTCDate(earliest.getUTCDate() + 30);
  return { received, earliest };
}

async function authorize(tx: Tx, req: Request, staff: boolean, lock: boolean) {
  const actor = req.user!;
  if (lock)
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
  const user = await tx.user.findFirst({
    where: { id: actor.id, supabaseId: actor.supabaseId, status: 'ACTIVE' },
    select: { id: true, maintenanceIdentityRevision: true },
  });
  const grants = await authorizationService.getUserPermissionsInTransaction(
    tx,
    actor.id,
  );
  if (
    !user ||
    !grants.roles.includes(staff ? RoleName.ADMIN : RoleName.TENANT) ||
    !grants.permissions.includes(
      staff ? Permission.LEASE_TERMINATE : Permission.MAINTENANCE_OWN,
    )
  ) {
    throw new ForbiddenError();
  }
  return user;
}

async function tenantScope(tx: Tx, req: Request, lock: boolean) {
  const user = await authorize(tx, req, false, lock);
  if (lock)
    await tx.$queryRaw`SELECT id FROM tenants WHERE user_id = ${user.id} FOR UPDATE`;
  const tenant = await tx.tenant.findUnique({ where: { userId: user.id } });
  if (!tenant) throw new NotFoundError('Tenant profile');
  return {
    tenantId: tenant.id,
    identity: {
      submitterId: user.id,
      identityRevision: user.maintenanceIdentityRevision,
      bindingRevision: tenant.maintenanceBindingRevision,
    },
  };
}

function eligible(tenantId: string, received: Date): Prisma.LeaseWhereInput {
  return {
    tenantId,
    status: 'ACTIVE',
    startDate: { lte: received },
    actualEndDate: null,
    OR: [{ endDate: null }, { endDate: { gte: received } }],
  };
}

async function audit(
  tx: Tx,
  req: Request,
  row: { id: string; leaseId: string; status: string },
) {
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: req.user!.id,
    actorType: ActorType.USER,
    entity: 'TenantNotice',
    entityId: row.id,
    action: 'TENANT_NOTICE_' + row.status,
    newValues: { status: row.status, leaseId: row.leaseId },
  });
}

export const tenantNoticeRouter = Router();
const tenant = Router();
const staff = Router();
for (const router of [tenant, staff]) {
  router.use(asyncHandler(authenticate), (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
}
tenantNoticeRouter.use('/tenant/notices', tenant);
tenantNoticeRouter.use('/admin/tenant-notices', staff);

const printableStatus = {
  SUBMITTED: 'Awaiting review',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

for (const [router, isStaff] of [[tenant, false], [staff, true]] as const) {
  router.get(
    '/:id/pdf',
    asyncHandler(async (req, res) => {
      const noticeId = z.string().uuid().parse(req.params['id']);
      const notice = await prisma.$transaction(async (tx) => {
        if (isStaff) await authorize(tx, req, true, false);
        const scope = isStaff ? null : await tenantScope(tx, req, false);
        const notice = await tx.tenantNotice.findFirst({
          where: {
            id: noticeId,
            ...(scope && { ...scope.identity, lease: { tenantId: scope.tenantId } }),
          },
          select,
        });
        if (!notice) throw new NotFoundError('Tenant notice');
        return notice;
      });
      const date = (value: Date) => value.toISOString().slice(0, 10);
      const fields: Array<[string, string]> = [
        ['Notice ID', notice.id],
        ['Lease', notice.lease.reference],
        ['Status', printableStatus[notice.status]],
        ['Submitted at', formatEat(notice.submittedAt)],
        ['Received date (EAT)', date(notice.receivedOn)],
        ['Requested move-out date (EAT)', date(notice.moveOutOn)],
      ];
      if (notice.decidedAt) fields.push(['Status updated at', formatEat(notice.decidedAt)]);
      if (notice.message) fields.push(['Message to tenant', notice.message]);
      const pdf = await renderPrintableDocument('Tenant move-out notice', fields);
      res.attachment('tenant-notice-' + notice.id + '.pdf').type('pdf').send(pdf);
    }),
  );
}

tenant.get(
  '/status-summary',
  asyncHandler(async (req, res) => {
    const summary = await prisma.$transaction(async (tx) => {
      const scope = await tenantScope(tx, req, false);
      return tx.tenantNotice.groupBy({
        by: ['status'],
        where: { ...scope.identity, lease: { tenantId: scope.tenantId } },
        _count: { _all: true },
      });
    });
    res.json({
      counts: Object.fromEntries(
        summary.map(({ status, _count }) => [status, _count._all]),
      ),
    });
  }),
);

staff.get(
  '/status-summary',
  asyncHandler(async (req, res) => {
    const count = await prisma.$transaction(async (tx) => {
      await authorize(tx, req, true, false);
      return tx.tenantNotice.count({ where: { status: 'SUBMITTED' } });
    });
    res.json({ counts: { SUBMITTED: count } });
  }),
);

tenant.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page: current } = page.parse(req.query);
    const result = await prisma.$transaction(async (tx) => {
      const scope = await tenantScope(tx, req, false);
      const { received, earliest } = noticeDates(new Date());
      const leases = await tx.lease.findMany({
        where: eligible(scope.tenantId, received),
        select: { id: true, reference: true },
        orderBy: { reference: 'asc' },
      });
      const notices = await tx.tenantNotice.findMany({
        where: { ...scope.identity, lease: { tenantId: scope.tenantId } },
        select,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (current - 1) * 25,
        take: 26,
      });
      return {
        leases,
        earliestMoveOutOn: earliest,
        notices: notices.slice(0, 25),
        hasMore: notices.length > 25,
      };
    });
    res.json(result);
  }),
);

tenant.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = submit.parse(req.body);
    const row = await prisma.$transaction(async (tx) => {
      const scope = await tenantScope(tx, req, true);
      await tx.$queryRaw`SELECT id FROM leases WHERE id = ${input.leaseId} AND tenant_id = ${scope.tenantId} FOR UPDATE`;
      const now = new Date();
      const { received, earliest } = noticeDates(now);
      const lease = await tx.lease.findFirst({
        where: { id: input.leaseId, ...eligible(scope.tenantId, received) },
      });
      if (!lease) throw new NotFoundError('Eligible lease');
      const moveOut = new Date(input.moveOutOn + 'T00:00:00.000Z');
      if (moveOut < earliest)
        throw new ConflictError(
          'Choose a move-out date at least 30 calendar days after submission.',
        );
      const previous = await tx.tenantNotice.findFirst({
        where: { leaseId: lease.id, status: { in: ['SUBMITTED', 'ACCEPTED'] } },
      });
      if (previous)
        throw new ConflictError(
          'This lease already has an open or accepted notice.',
        );
      const row = await tx.tenantNotice.create({
        data: {
          ...scope.identity,
          leaseId: lease.id,
          submittedAt: now,
          receivedOn: received,
          earliestMoveOutOn: earliest,
          moveOutOn: moveOut,
        },
        select,
      });
      await audit(tx, req, row);
      return row;
    });
    res.status(201).json(row);
  }),
);

tenant.post(
  '/:id/withdraw',
  asyncHandler(async (req, res) => {
    const row = await prisma.$transaction(async (tx) => {
      const scope = await tenantScope(tx, req, true);
      const prior = await tx.tenantNotice.findFirst({
        where: {
          id: z.string().uuid().parse(req.params['id']),
          ...scope.identity,
          lease: { tenantId: scope.tenantId },
        },
      });
      if (!prior) throw new NotFoundError('Tenant notice');
      const changed = await tx.tenantNotice.updateMany({
        where: { id: prior.id, status: 'SUBMITTED' },
        data: {
          status: 'WITHDRAWN',
          decidedAt: new Date(),
          decidedBy: scope.identity.submitterId,
        },
      });
      if (!changed.count)
        throw new ConflictError('This notice has already been decided.');
      const row = await tx.tenantNotice.findUniqueOrThrow({
        where: { id: prior.id },
        select,
      });
      await audit(tx, req, row);
      return row;
    });
    res.json(row);
  }),
);

staff.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page: current } = page.parse(req.query);
    const result = await prisma.$transaction(async (tx) => {
      await authorize(tx, req, true, false);
      const notices = await tx.tenantNotice.findMany({
        select,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip: (current - 1) * 25,
        take: 26,
      });
      return { notices: notices.slice(0, 25), hasMore: notices.length > 25 };
    });
    res.json(result);
  }),
);

staff.post(
  '/:id/decision',
  asyncHandler(async (req, res) => {
    const input = decision.parse(req.body);
    const row = await prisma.$transaction(async (tx) => {
      const actor = await authorize(tx, req, true, true);
      const prior = await tx.tenantNotice.findUnique({
        where: { id: z.string().uuid().parse(req.params['id']) },
      });
      if (!prior) throw new NotFoundError('Tenant notice');
      if (prior.submitterId === actor.id) throw new ForbiddenError();
      const changed = await tx.tenantNotice.updateMany({
        where: { id: prior.id, status: 'SUBMITTED' },
        data: { ...input, decidedAt: new Date(), decidedBy: actor.id },
      });
      if (!changed.count)
        throw new ConflictError('This notice has already been decided.');
      const row = await tx.tenantNotice.findUniqueOrThrow({
        where: { id: prior.id },
        select,
      });
      await audit(tx, req, row);
      return row;
    });
    res.json(row);
  }),
);
