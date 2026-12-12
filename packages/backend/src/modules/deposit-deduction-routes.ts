import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import sharp from 'sharp';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import { logger } from '@middleware/logger';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { authorizationService } from '@security/authorization-service';
import { RoleName } from '@security/permissions';

const root = '/deposit-deductions';
const eligibleLeaseStatuses = ['ACTIVE', 'EXPIRED', 'TERMINATED'] as const;
const windowMs = 14 * 86400000;
const note = z.string().trim().min(3).max(2000);
const money = z.number().int().positive().max(100_000_000);
const items = z
  .array(
    z
      .object({
        note,
        amountMinor: money,
        costReference: note,
        damageReportId: z.string().uuid().optional(),
      })
      .strict(),
  )
  .min(1)
  .max(15);
const submission = z
  .object({
    leaseReference: z.string().trim().min(1).max(64),
    items,
    photo: z
      .string()
      .max(900000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .optional(),
  })
  .strict();
const decision = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('VERIFY_BALANCE'),
      heldMinor: money,
      evidence: note,
    })
    .strict(),
  z.object({ action: z.literal('PUBLISH') }).strict(),
  z.object({ action: z.literal('ACKNOWLEDGE') }).strict(),
  z.object({ action: z.literal('VERIFY_DELIVERY'), evidence: note }).strict(),
  z
    .object({
      action: z.literal('DISPUTE'),
      itemIndexes: z.array(z.number().int().min(0).max(14)).min(1).max(15),
      reason: note,
    })
    .strict(),
  z
    .object({ action: z.literal('RESOLVE'), reason: note, uphold: z.boolean() })
    .strict(),
  z.object({ action: z.literal('APPROVE') }).strict(),
  z.object({ action: z.literal('RETURN'), reason: note }).strict(),
]);

type Tx = Prisma.TransactionClient;
const reviewTransactionTimeoutMs = 15_000;

async function depositTransaction<T>(
  req: Request,
  operation: 'submit' | 'decide' | 'notifications' | 'accounting',
  run: (tx: Tx) => Promise<T>,
) {
  const started = Date.now();
  try {
    return await prisma.$transaction(run, { timeout: reviewTransactionTimeoutMs });
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError) {
      logger.error(
        {
          requestId: req.id,
          operation,
          databaseCode: cause.code,
          elapsedMs: Date.now() - started,
        },
        'Deposit review database transaction failed',
      );
    }
    throw cause;
  }
}

async function actorFor(tx: Tx, req: Request, write = false) {
  const actor = req.user!;
  if (write)
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR SHARE`;
  const account = await tx.user.findFirst({
    where: { id: actor.id, supabaseId: actor.supabaseId, status: 'ACTIVE' },
    select: { id: true, maintenanceIdentityRevision: true },
  });
  if (!account) throw new ForbiddenError();
  const { roles, permissions } =
    await authorizationService.getUserPermissionsInTransaction(tx, actor.id);
  return { ...account, roles, permissions };
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
const staffRole = (a: Actor, role: RoleName) => a.roles.includes(role);
const isAdmin = (a: Actor) => staffRole(a, RoleName.ADMIN);
const isFinance = (a: Actor) => staffRole(a, RoleName.FINANCE_OFFICER);
function assignment(
  actor: Actor,
  staffRole: 'CARETAKER' | 'PROPERTY_MANAGER',
  time: Date,
  write = false,
): Prisma.PropertyManagementAssignmentWhereInput {
  return {
    userId: actor.id,
    identityRevision: actor.maintenanceIdentityRevision,
    staffRole,
    revokedAt: null,
    startsAt: { lte: time },
    endsAt: { gt: time },
    capabilities: {
      has: write ? (staffRole === 'CARETAKER' ? 'EXECUTE' : 'VERIFY') : 'READ',
    },
  };
}

async function assigned(
  tx: Tx,
  actor: Actor,
  propertyId: string,
  role: 'CARETAKER' | 'PROPERTY_MANAGER',
  write = false,
) {
  if (!actor.roles.includes(role as RoleName)) return false;
  const where = { propertyId, ...assignment(actor, role, new Date(), write) };
  if (write) {
    const grants = await tx.propertyManagementAssignment.findMany({
      where,
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (!grants.length) return false;
    await tx.$queryRaw`SELECT id FROM property_management_assignments WHERE id IN (${Prisma.join(grants.map((grant) => grant.id))}) ORDER BY id FOR SHARE`;
    where.endsAt = { gt: new Date() };
  }
  return Boolean(
    await tx.propertyManagementAssignment.findFirst({
      where,
      select: { id: true },
    }),
  );
}

function landlordScope(actor: Actor, time: Date): Prisma.PropertyWhereInput {
  const date = new Date(nairobiDate(time));
  return {
    ownershipShares: {
      some: {
        startDate: { lte: date },
        OR: [{ endDate: null }, { endDate: { gte: date } }],
        landlord: { userId: actor.id, status: 'ACTIVE' },
      },
    },
  };
}

const dataSelect = {
  id: true,
  leaseId: true,
  propertyId: true,
  preparedBy: true,
  createdAt: true,
  items: true,
  totalMinor: true,
  tenantUserId: true,
  tenantBindingRevision: true,
  status: true,
  heldMinor: true,
  balanceEvidence: true,
  deliveryEvidence: true,
  verifiedBy: true,
  verifiedAt: true,
  publishedAt: true,
  deliveredAt: true,
  dispute: true,
  disputeReview: true,
  reviewedBy: true,
  approvedBy: true,
  approvalSnapshot: true,
  returnReason: true,
  lease: {
    select: {
      reference: true,
      tenant: { select: { userId: true, maintenanceBindingRevision: true } },
    },
  },
  property: { select: { name: true } },
} satisfies Prisma.DepositDeductionCaseSelect;
type Case = Prisma.DepositDeductionCaseGetPayload<{
  select: typeof dataSelect;
}>;
const isTenant = (actor: Actor, row: Case) =>
  staffRole(actor, RoleName.TENANT) &&
  row.tenantUserId === actor.id &&
  row.lease.tenant.userId === actor.id &&
  row.lease.tenant.maintenanceBindingRevision === row.tenantBindingRevision &&
  row.publishedAt !== null;

function show(row: Case, audience: 'staff' | 'tenant' | 'landlord') {
  const summary = {
    id: row.id,
    leaseReference: row.lease.reference,
    property: row.property.name,
    status: row.status,
  };
  if (audience === 'landlord') {
    return {
      ...summary,
      particulars: items.parse(row.items).map(({ note, amountMinor }) => ({ note, amountMinor })),
    };
  }
  return {
    ...summary,
    items: row.items,
    totalMinor: row.totalMinor,
    heldMinor: row.heldMinor,
    deliveredAt: row.deliveredAt,
    publishedAt: row.publishedAt,
    deadline: row.deliveredAt
      ? new Date(row.deliveredAt.getTime() + windowMs)
      : null,
    dispute: row.dispute,
    disputeReview: row.disputeReview,
    returnReason: row.returnReason,
    ...(audience === 'staff'
      ? {
          preparedBy: row.preparedBy,
          verifiedAt: row.verifiedAt,
          balanceEvidence: row.balanceEvidence,
          deliveryEvidence: row.deliveryEvidence,
        }
      : {}),
  };
}

async function record(
  tx: Tx,
  req: Request,
  row: Case,
  action: string,
  details: Prisma.InputJsonValue = {},
) {
  await auditService.logInTransaction(tx, {
    requestId: req.id,
    userId: req.user!.id,
    actorType: ActorType.USER,
    entity: 'DepositDeductionCase',
    entityId: row.id,
    action: 'DEPOSIT_DEDUCTION_' + action,
    newValues: { leaseId: row.leaseId, status: row.status, details },
  });
}

export const depositDeductionRouter = Router();
depositDeductionRouter.use(root, (req, res, next) => {
  if (
    process.env['VITE_HOSTED_UAT'] !== 'true' &&
    !(
      process.env['NODE_ENV'] === 'development' &&
      process.env['UAT_MODE'] === 'true'
    )
  ) {
    return next(new NotFoundError('Deposit deduction review'));
  }
  res.set('Cache-Control', 'private, no-store');
  return asyncHandler(authenticate)(req, res, next);
});

depositDeductionRouter.get(
  root + '/options',
  asyncHandler(async (req, res) => {
    const { q, leaseReference } = z
      .object({
        q: z.string().trim().max(100).default(''),
        leaseReference: z.string().trim().min(1).max(64).optional(),
      })
      .strict()
      .parse(req.query);
    const options = await prisma.$transaction(async (tx) => {
      const actor = await actorFor(tx, req);
      if (!staffRole(actor, RoleName.CARETAKER)) throw new ForbiddenError();
      const eligible: Prisma.LeaseWhereInput = {
        status: { in: [...eligibleLeaseStatuses] },
        unit: {
          property: {
            operationsAssignments: {
              some: assignment(actor, 'CARETAKER', new Date(), true),
            },
          },
        },
      };
      const match = { contains: q, mode: 'insensitive' } as const;
      if (leaseReference) {
        const lease = await tx.lease.findFirst({
          where: { ...eligible, reference: leaseReference },
          select: {
            damageReports: {
              where: q
                ? { OR: [{ reference: match }, { description: match }] }
                : {},
              orderBy: { sequence: 'desc' },
              take: 25,
              select: { id: true, reference: true, description: true },
            },
          },
        });
        if (!lease) throw new NotFoundError('Lease');
        return lease.damageReports.map(({ id, reference, description }) => ({
          id,
          label: reference + ' · ' + description.slice(0, 100),
        }));
      }
      const leases = await tx.lease.findMany({
        where: {
          ...eligible,
          depositDeductionCases: { none: { status: { not: 'RETURNED' } } },
          ...(q && {
            OR: [
              { reference: match },
              { unit: { reference: match } },
              { unit: { property: { name: match } } },
            ],
          }),
        },
        select: {
          reference: true,
          unit: {
            select: { reference: true, property: { select: { name: true } } },
          },
        },
        orderBy: { reference: 'asc' },
        take: 25,
      });
      return leases.map(({ reference, unit }) => ({
        id: reference,
        label: reference + ' · ' + unit.property.name + ' · ' + unit.reference,
      }));
    });
    res.json({ options });
  }),
);

depositDeductionRouter.get(
  root + '/notifications',
  asyncHandler(async (req, res) => {
    const count = await depositTransaction(req, 'notifications', async (tx) => {
      const actor = await actorFor(tx, req);
      if (!staffRole(actor, RoleName.TENANT)) return 0;
      const [result] = await tx.$queryRaw<
        Array<{ count: bigint }>
      >`SELECT COUNT(*) AS count
      FROM deposit_deduction_cases c JOIN leases l ON l.id = c.lease_id JOIN tenants t ON t.id = l.tenant_id
      WHERE c.tenant_user_id = ${actor.id} AND t.user_id = ${actor.id}
        AND c.tenant_binding_revision = t.maintenance_binding_revision AND c.published_at IS NOT NULL
        AND c.delivered_at IS NULL AND c.status = 'PUBLISHED'`;
      return Number(result?.count ?? 0);
    });
    res.json({ count });
  }),
);
depositDeductionRouter.get(
  root,
  asyncHandler(async (req, res) => {
    const result = await prisma.$transaction(async (tx) => {
      const actor = await actorFor(tx, req);
      const now = new Date();
      const staff = isAdmin(actor) || isFinance(actor);
      const tenant = staffRole(actor, RoleName.TENANT);
      const landlord = staffRole(actor, RoleName.LANDLORD);
      const where: Prisma.DepositDeductionCaseWhereInput = staff
        ? {}
        : {
            OR: [
              ...(staffRole(actor, RoleName.CARETAKER)
                ? [
                    {
                      preparedBy: actor.id,
                      property: {
                        operationsAssignments: {
                          some: assignment(actor, 'CARETAKER', now),
                        },
                      },
                    },
                  ]
                : []),
              ...(staffRole(actor, RoleName.PROPERTY_MANAGER)
                ? [
                    {
                      property: {
                        operationsAssignments: {
                          some: assignment(actor, 'PROPERTY_MANAGER', now),
                        },
                      },
                    },
                  ]
                : []),
              ...(tenant
                ? [
                    {
                      tenantUserId: actor.id,
                      publishedAt: { not: null },
                      lease: { tenant: { userId: actor.id } },
                    },
                  ]
                : []),
              ...(landlord
                ? [
                    {
                      property: landlordScope(actor, now),
                      publishedAt: { not: null },
                    },
                  ]
                : []),
            ],
          };
      const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .default(1)
        .parse(req.query['page']);
      const rows = await tx.depositDeductionCase.findMany({
        where,
        select: dataSelect,
        take: 26,
        skip: (page - 1) * 25,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const visible = [];
      for (const row of rows.slice(0, 25)) {
        if (
          staff ||
          (row.preparedBy === actor.id &&
            (await assigned(tx, actor, row.propertyId, 'CARETAKER'))) ||
          (await assigned(tx, actor, row.propertyId, 'PROPERTY_MANAGER'))
        )
          visible.push(show(row, 'staff'));
        else if (isTenant(actor, row)) visible.push(show(row, 'tenant'));
        else if (
          landlord &&
          row.publishedAt &&
          (await tx.property.findFirst({
            where: { id: row.propertyId, ...landlordScope(actor, now) },
            select: { id: true },
          }))
        )
          visible.push(show(row, 'landlord'));
      }
      return { cases: visible, hasMore: rows.length > 25 };
    });
    res.json(result);
  }),
);

depositDeductionRouter.post(
  root,
  asyncHandler(async (req, res) => {
    const input = submission.parse(req.body);
    let photo: Buffer | undefined;
    if (input.photo) {
      try {
        const source = sharp(Buffer.from(input.photo, 'base64'), {
          limitInputPixels: 20_000_000,
        });
        const { format } = await source.metadata();
        if (!format || !['jpeg', 'png', 'webp'].includes(format))
          throw new Error('Unsupported format');
        photo = await source
          .rotate()
          .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
      } catch {
        throw new ValidationError(
          'Choose a readable JPEG, PNG, or WebP photo.',
        );
      }
      if (photo.length > 700000)
        throw new ValidationError('Choose a smaller photo.');
    }
    const row = await depositTransaction(req, 'submit', async (tx) => {
      const actor = await actorFor(tx, req, true);
      if (!staffRole(actor, RoleName.CARETAKER)) throw new ForbiddenError();
      const lease = await tx.lease.findUnique({
        where: { reference: input.leaseReference },
        select: { id: true },
      });
      if (!lease) throw new NotFoundError('Lease');
      await tx.$queryRaw`SELECT id FROM leases WHERE id = ${lease.id} FOR UPDATE`;
      const current = await tx.lease.findFirst({
        where: {
          id: lease.id,
          status: { in: [...eligibleLeaseStatuses] },
        },
        select: { unit: { select: { propertyId: true } }, tenantId: true },
      });
      if (
        !current ||
        !(await assigned(tx, actor, current.unit.propertyId, 'CARETAKER', true))
      )
        throw new NotFoundError('Lease');
      await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${current.tenantId} FOR SHARE`;
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: current.tenantId },
        select: { userId: true, maintenanceBindingRevision: true },
      });
      const links = [
        ...new Set(
          input.items.flatMap((item) =>
            item.damageReportId ? [item.damageReportId] : [],
          ),
        ),
      ];
      if (
        links.length &&
        (await tx.leaseDamageReport.count({
          where: { leaseId: lease.id, id: { in: links } },
        })) !== links.length
      )
        throw new ValidationError('Damage report must belong to this lease.');
      if (
        await tx.depositDeductionCase.findFirst({
          where: { leaseId: lease.id, status: { not: 'RETURNED' } },
          select: { id: true },
        })
      )
        throw new ConflictError('This lease already has a deduction case.');
      const created = await tx.depositDeductionCase.create({
        data: {
          leaseId: lease.id,
          propertyId: current.unit.propertyId,
          preparedBy: actor.id,
          tenantUserId: tenant.userId,
          tenantBindingRevision: tenant.maintenanceBindingRevision,
          items: input.items,
          totalMinor: input.items.reduce(
            (sum, item) => sum + item.amountMinor,
            0,
          ),
          ...(photo ? { photo } : {}),
        },
        select: dataSelect,
      });
      await record(tx, req, created, 'SUBMITTED', {
        totalMinor: created.totalMinor,
      });
      return created;
    });
    res.status(201).json(show(row, 'staff'));
  }),
);

depositDeductionRouter.get(
  root + '/:id/photo',
  asyncHandler(async (req, res) => {
    const data = await prisma.$transaction(async (tx) => {
      const actor = await actorFor(tx, req);
      const id = z.string().uuid().parse(req.params['id']);
      const row = await tx.depositDeductionCase.findUnique({
        where: { id },
        select: dataSelect,
      });
      if (
        !row ||
        !(
          isAdmin(actor) ||
          isFinance(actor) ||
          isTenant(actor, row) ||
          (row.preparedBy === actor.id &&
            (await assigned(tx, actor, row.propertyId, 'CARETAKER'))) ||
          (await assigned(tx, actor, row.propertyId, 'PROPERTY_MANAGER'))
        )
      )
        throw new NotFoundError('Evidence');
      return tx.depositDeductionCase.findUnique({
        where: { id },
        select: { photo: true },
      });
    });
    if (!data?.photo) throw new NotFoundError('Evidence');
    res.type('jpeg').send(data.photo);
  }),
);

depositDeductionRouter.post(
  root + '/:id/decision',
  asyncHandler(async (req, res) => {
    const input = decision.parse(req.body);
    const id = z.string().uuid().parse(req.params['id']);
    const result = await depositTransaction(req, 'decide', async (tx) => {
      const actor = await actorFor(tx, req, true);
      await tx.$queryRaw`SELECT id FROM deposit_deduction_cases WHERE id = ${id} FOR UPDATE`;
      const target = await tx.depositDeductionCase.findUnique({
        where: { id },
        select: dataSelect,
      });
      if (!target) throw new NotFoundError('Deposit deduction case');
      await tx.$queryRaw`SELECT tenant.id FROM tenants tenant JOIN leases lease ON lease.tenant_id = tenant.id WHERE lease.id = ${target.leaseId} FOR SHARE OF tenant`;
      const row = await tx.depositDeductionCase.findUniqueOrThrow({
        where: { id },
        select: dataSelect,
      });
      const tenant = isTenant(actor, row);
      const independent = actor.id !== row.preparedBy;
      const manager =
        input.action === 'RESOLVE' &&
        (await assigned(tx, actor, row.propertyId, 'PROPERTY_MANAGER', true));
      const finance = isFinance(actor);
      const admin = isAdmin(actor);
      const now = new Date();
      const deadline = row.deliveredAt
        ? row.deliveredAt.getTime() + windowMs
        : null;
      function require(check: boolean, message: string) {
        if (!check) throw new ConflictError(message);
      }
      let data: Prisma.DepositDeductionCaseUpdateInput;
      let details: Prisma.InputJsonValue = {};
      switch (input.action) {
        case 'VERIFY_BALANCE':
          if (!finance || !independent) throw new ForbiddenError();
          require(row.status === 'SUBMITTED' &&
            !row.verifiedAt, 'Balance verification requires an unverified submitted case.');
          require(input.heldMinor >=
            row.totalMinor, 'Proposed deductions exceed the verified deposit held.');
          data = {
            heldMinor: input.heldMinor,
            balanceEvidence: input.evidence,
            verifiedBy: actor.id,
            verifiedAt: now,
          };
          details = { heldMinor: input.heldMinor };
          break;
        case 'PUBLISH':
          if (!finance || !independent) throw new ForbiddenError();
          require(row.status === 'SUBMITTED' &&
            Boolean(
              row.verifiedAt,
            ), 'Verify the held deposit before publishing.');
          require(Boolean(row.tenantUserId) &&
            row.tenantUserId === row.lease.tenant.userId &&
            row.tenantBindingRevision ===
              row.lease.tenant
                .maintenanceBindingRevision, 'The tenant account must be linked and match the submitted case.');
          data = { status: 'PUBLISHED', publishedAt: now };
          break;
        case 'ACKNOWLEDGE':
        case 'VERIFY_DELIVERY':
          if (
            input.action === 'ACKNOWLEDGE' ? !tenant : !finance || !independent
          )
            throw new NotFoundError('Deposit deduction case');
          require(row.status === 'PUBLISHED' &&
            !row.deliveredAt, 'A published statement must be awaiting delivery.');
          require(row.tenantUserId === row.lease.tenant.userId &&
            row.tenantBindingRevision ===
              row.lease.tenant
                .maintenanceBindingRevision, 'The tenant account changed.');
          data = {
            deliveredAt: now,
            deliveryEvidence:
              input.action === 'ACKNOWLEDGE'
                ? 'Tenant portal acknowledgement'
                : input.evidence,
          };
          break;
        case 'DISPUTE': {
          if (!tenant) throw new NotFoundError('Deposit deduction case');
          require(row.status === 'PUBLISHED' &&
            deadline !== null &&
            now.getTime() < deadline &&
            row.dispute ===
              null, 'The response window is unavailable or a dispute already exists.');
          const itemCount = items.parse(row.items).length;
          require(input.itemIndexes.every(
            (index) => index < itemCount,
          ), 'Choose items on this statement.');
          data = {
            status: 'DISPUTED',
            dispute: {
              itemIndexes: [...new Set(input.itemIndexes)],
              reason: input.reason,
              submittedAt: now.toISOString(),
            },
          };
          break;
        }
        case 'RESOLVE':
          if (!manager || !independent || actor.id === row.approvedBy)
            throw new ForbiddenError();
          require(row.status ===
            'DISPUTED', 'An unresolved dispute is required.');
          data = {
            status: input.uphold ? 'PUBLISHED' : 'RETURNED',
            disputeReview: input.reason,
            reviewedBy: actor.id,
            ...(!input.uphold ? { returnReason: input.reason } : {}),
          };
          break;
        case 'APPROVE':
          if (
            !admin ||
            !independent ||
            actor.id === row.reviewedBy ||
            actor.id === row.verifiedBy
          )
            throw new ForbiddenError();
          require(row.status === 'PUBLISHED' &&
            deadline !== null &&
            now.getTime() >= deadline &&
            row.verifiedAt !== null &&
            (row.dispute === null || row.disputeReview !== null) &&
            row.tenantUserId === row.lease.tenant.userId &&
            row.tenantBindingRevision ===
              row.lease.tenant
                .maintenanceBindingRevision, 'Approval requires verified delivery, an elapsed response period, and resolved disputes.');
          data = {
            status: 'APPROVED',
            approvedBy: actor.id,
            approvalSnapshot: fingerprint(approvedTerms({ ...row, approvedBy: actor.id })),
          };
          break;
        case 'RETURN':
          if (!admin || !independent) throw new ForbiddenError();
          require(row.status === 'SUBMITTED' ||
            row.status ===
              'PUBLISHED', 'Only open, undisputed cases may be returned.');
          data = { status: 'RETURNED', returnReason: input.reason };
          break;
      }
      const updated = await tx.depositDeductionCase.update({
        where: { id },
        data,
        select: dataSelect,
      });
      await record(tx, req, updated, input.action, details);
      return show(updated, tenant ? 'tenant' : 'staff');
    });
    res.json(result);
  }),
);

const postingInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('PREPARE_POSITION'), source: z.string().trim().toLowerCase().min(3).max(120), evidence: note, openingMinor: money }).strict(),
  z.object({ action: z.literal('VERIFY_POSITION') }).strict(),
  z.object({ action: z.literal('POST'), preview: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ action: z.literal('PROPOSE_REVERSAL'), reason: note }).strict(),
  z.object({ action: z.literal('REVERSE'), proposalId: z.string().uuid() }).strict(),
]);

const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

function approvedTerms(row: Case) {
  return {
    leaseId: row.leaseId,
    propertyId: row.propertyId,
    tenantUserId: row.tenantUserId,
    tenantBindingRevision: row.tenantBindingRevision,
    items: items.parse(row.items),
    totalMinor: row.totalMinor,
    heldMinor: row.heldMinor,
    deliveredAt: row.deliveredAt?.toISOString(),
    verifiedBy: row.verifiedBy,
    verifiedAt: row.verifiedAt?.toISOString(),
    deliveryEvidence: row.deliveryEvidence,
    balanceEvidence: row.balanceEvidence,
    preparedBy: row.preparedBy,
    reviewedBy: row.reviewedBy,
    dispute: row.dispute,
    disputeReview: row.disputeReview,
    approvedBy: row.approvedBy,
  };
}

function postingEnabled() {
  if (
    !['development', 'test'].includes(process.env['NODE_ENV'] ?? '') ||
    process.env['VERCEL'] ||
    process.env['UAT_MODE'] !== 'true' ||
    process.env['DEPOSIT_POSTING_UAT_ENABLED'] !== 'true'
  ) return false;
  try {
    const url = new URL(process.env['DATABASE_URL'] ?? '');
    return ['127.0.0.1', '[::1]'].includes(url.hostname) &&
      (url.pathname === '/property_insiders_uat' ||
        (process.env['NODE_ENV'] === 'test' && ['/property_insiders_ci', '/property_insiders_test'].includes(url.pathname)));
  } catch {
    return false;
  }
}

depositDeductionRouter.all(
  root + '/:id/accounting',
  asyncHandler(async (req, res) => {
    if (!postingEnabled() || !['GET', 'POST'].includes(req.method)) {
      throw new NotFoundError('Deposit accounting');
    }
    const id = z.string().uuid().parse(req.params['id']);
    const input = req.method === 'POST' ? postingInput.parse(req.body) : null;
    const result = await depositTransaction(req, 'accounting', async (tx) => {
      const actor = await actorFor(tx, req, Boolean(input));
      const tenantReader = staffRole(actor, RoleName.TENANT) && !input;
      if (!isFinance(actor) && !isAdmin(actor) && !tenantReader) throw new ForbiddenError();
      const [db] = await tx.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
      if (db?.name !== new URL(process.env['DATABASE_URL']!).pathname.slice(1)) throw new NotFoundError('Deposit accounting');
      await tx.$queryRaw`SELECT id FROM deposit_deduction_cases WHERE id = ${id} FOR UPDATE`;
      const target = await tx.depositDeductionCase.findUnique({ where: { id }, select: dataSelect });
      if (!target || !process.env['DEPOSIT_POSTING_UAT_PROPERTY_IDS']?.split(',').map((value) => value.trim()).includes(target.propertyId)) {
        throw new NotFoundError('Deposit accounting');
      }
      await tx.$queryRaw`SELECT t.id FROM tenants t JOIN leases l ON l.tenant_id = t.id WHERE l.id = ${target.leaseId} FOR SHARE OF t`;
      const row = await tx.depositDeductionCase.findUniqueOrThrow({ where: { id }, select: dataSelect });
      const tenant = !isFinance(actor) && !isAdmin(actor);
      if (tenant && !isTenant(actor, row)) throw new NotFoundError('Deposit accounting');
      const current = await tx.depositPosition.findUnique({ where: { caseId: id }, include: { entries: { orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }] } } });
      const movements = current?.entries ?? [];
      const opening = movements.find((entry) => entry.kind === 'OPENING');
      const posted = movements.find((entry) => entry.kind === 'POST');
      const proposal = movements.find((entry) => entry.kind === 'REVERSE_PROPOSAL');
      const reversed = movements.find((entry) => entry.kind === 'REVERSE');
      const balance = movements.reduce((sum, entry) => sum + entry.amountMinor, 0);
      const approvedFingerprint = fingerprint(approvedTerms(row));
      const preview = opening && !posted && balance >= row.totalMinor &&
        row.approvalSnapshot === approvedFingerprint
        ? fingerprint([id, approvedFingerprint, opening.id, balance])
        : null;
      if (!input) {
        const { effectiveThrough, recordedThrough } = z.object({
          effectiveThrough: z.string().date().optional(),
          recordedThrough: z.string().datetime({ offset: true }).optional(),
        }).strict().parse(req.query);
        const visible = movements.filter((entry) =>
          (!effectiveThrough || entry.effectiveDate.toISOString().slice(0, 10) <= effectiveThrough) &&
          (!recordedThrough || entry.recordedAt.getTime() <= Date.parse(recordedThrough)));
        const visiblePosting = visible.find((entry) => entry.kind === 'POST');
        const visibleReversal = visible.find((entry) => entry.kind === 'REVERSE');
        const summary = {
          approvedMinor: row.totalMinor,
          postedMinor: -(visiblePosting?.amountMinor ?? 0),
          reversedMinor: visibleReversal?.amountMinor ?? 0,
          netDeductedMinor: -(visiblePosting?.amountMinor ?? 0) - (visibleReversal?.amountMinor ?? 0),
        };
        if (tenant) return { postedMinor: summary.postedMinor, reversedMinor: summary.reversedMinor, netDeductedMinor: summary.netDeductedMinor };
        return {
          ...summary,
          verifiedHeldMinor: row.heldMinor,
          openingMinor: visible.find((entry) => entry.kind === 'OPENING')?.amountMinor ?? 0,
          remainingMinor: visible.reduce((sum, entry) => sum + entry.amountMinor, 0),
          effectiveThrough, recordedThrough,
          position: current && { source: current.sourceKey, evidence: current.evidence, openingMinor: current.openingMinor },
          movements: visible,
          preview: effectiveThrough || recordedThrough ? null : preview,
          damageRecoveryClearingMinor: summary.netDeductedMinor,
          afterPostingMinor: !effectiveThrough && !recordedThrough && preview ? balance - row.totalMinor : null,
          proposalId: visible.find((entry) => entry.kind === 'REVERSE_PROPOSAL')?.id ?? null,
        };
      }

      const separated = ![row.preparedBy, row.verifiedBy, row.reviewedBy, row.approvedBy].includes(actor.id);
      if (input.action === 'REVERSE' ? !isAdmin(actor) : !isFinance(actor)) throw new ForbiddenError();
      if (input.action === 'POST' && (!separated || actor.id === opening?.actorId || actor.id === current?.preparedBy)) {
        throw new ForbiddenError();
      }
      if (input.action !== 'REVERSE' && input.action !== 'PROPOSE_REVERSAL') {
        if (row.status !== 'APPROVED' || row.approvalSnapshot !== approvedFingerprint ||
          !row.approvedBy || !row.verifiedBy || !row.tenantUserId ||
          row.tenantUserId !== row.lease.tenant.userId ||
          row.tenantBindingRevision !== row.lease.tenant.maintenanceBindingRevision ||
          !row.deliveredAt || Date.now() < row.deliveredAt.getTime() + windowMs ||
          (row.dispute !== null && (!row.reviewedBy || !row.disputeReview))) {
          throw new ConflictError('A current, independently approved statement snapshot is required.');
        }
      }
      if (input.action === 'PREPARE_POSITION') {
        if (current) {
          if (current.preparedBy === actor.id && current.sourceKey === input.source &&
              current.evidence === input.evidence && current.openingMinor === input.openingMinor) {
            return { caseId: id };
          }
          throw new ConflictError('This case already has a custody position.');
        }
        if (input.openingMinor !== row.heldMinor) {
          throw new ConflictError('Reconcile the opening balance to the verified amount held.');
        }
        try {
          await tx.depositPosition.create({ data: {
            caseId: id, leaseKey: row.leaseId, sourceKey: input.source,
            openingMinor: input.openingMinor, evidence: input.evidence, preparedBy: actor.id,
          } });
        } catch (cause) {
          if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') {
            throw new ConflictError('The custody source or lease already has a deposit position.');
          }
          throw cause;
        }
        await record(tx, req, row, 'CUSTODY_PREPARED', { openingMinor: input.openingMinor });
        return { caseId: id };
      }
      if (!current) throw new ConflictError('Prepare the custody position first.');
      const recordedAt = new Date();
      const effectiveDate = new Date(nairobiDate(recordedAt));
      async function append(kind: string, amountMinor: number, reference: string) {
        const movement = await tx.depositMovement.create({
          data: { caseId: id, kind, amountMinor, actorId: actor.id, reference, effectiveDate, recordedAt },
        });
        await record(tx, req, row, kind, { movementId: movement.id, amountMinor });
        return { movementId: movement.id };
      }
      switch (input.action) {
        case 'VERIFY_POSITION':
          if (current.preparedBy === actor.id) throw new ForbiddenError();
          if (opening?.actorId === actor.id) return { movementId: opening.id };
          if (opening) throw new ConflictError('The opening balance is already verified.');
          return append('OPENING', current.openingMinor, current.sourceKey);
        case 'POST':
          if (posted?.actorId === actor.id && posted.reference === input.preview) return { movementId: posted.id };
          if (!preview || preview !== input.preview) throw new ConflictError('Refresh the posting preview or resolve the balance exception.');
          return append('POST', -row.totalMinor, preview);
        case 'PROPOSE_REVERSAL':
          if (proposal?.actorId === actor.id && proposal.reference === input.reason) return { movementId: proposal.id };
          if (!posted || proposal || reversed) throw new ConflictError('An unreversed posting without an existing proposal is required.');
          return append('REVERSE_PROPOSAL', 0, input.reason);
        case 'REVERSE':
          if (!posted || !proposal || proposal.id !== input.proposalId) throw new ConflictError('A matching reversal proposal is required.');
          if (proposal.actorId === actor.id || posted.actorId === actor.id) throw new ForbiddenError();
          if (reversed?.actorId === actor.id) return { movementId: reversed.id };
          if (reversed) throw new ConflictError('This posting is already reversed.');
          return append('REVERSE', -posted.amountMinor, proposal.id);
      }
    });
    res.json(result);
  }),
);
