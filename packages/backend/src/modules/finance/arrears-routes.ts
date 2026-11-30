import { attributionModes } from './historical-attribution';
import { randomUUID } from 'node:crypto';
import { transact } from './finance-posting';
import { arrearsWatchlist } from './arrears-read';
import {
  disputeStatuses,
  paymentPerformance,
} from './payment-performance-read';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { ActorType } from '@modules/audit/audit.types';
import { csvCell } from '@modules/portfolio/portfolio-export';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  arrearsRows,
  arrearsSummary,
  buckets,
  dimensions,
  type ReportCutoff,
} from './arrears-read';

const id = z.string().trim().min(1).max(64);
const query = z.object({
  attributionMode: z.enum(attributionModes).optional(),
  businessDate: z.string().date().optional(),
  recordedThrough: z.string().datetime({ offset: true }).optional(),
  mode: z
    .enum(['AS_KNOWN_AT_TIME', 'RESTATED_AS_OF_RECORDED_THROUGH'])
    .default('AS_KNOWN_AT_TIME'),
  propertyId: id.optional(),
  buildingId: id.optional(),
  unitId: id.optional(),
  tenantId: id.optional(),
  leaseId: id.optional(),
  bucket: z.enum(buckets).optional(),
  search: z.string().trim().max(80).optional(),
  sort: z.enum(['due', 'balance']).default('due'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const exportLimit = 5000;
const disputeStatusQuery = z.enum(disputeStatuses).optional();
const login = asyncHandler(authenticate);
export const arrearsRouter = Router();

function reportQuery(value: unknown, allowHistorical = false) {
  const {
    businessDate: requestedDate,
    recordedThrough: instant,
    mode,
    attributionMode,
    page,
    limit,
    sort,
    tenantId,
    leaseId,
    propertyId,
    buildingId,
    unitId,
    bucket,
    search,
  } = query.parse(value);
  const now = new Date();
  const today = nairobiDate(now);
  const businessDate = requestedDate ?? today;
  if (mode === 'RESTATED_AS_OF_RECORDED_THROUGH' && !instant)
    throw new ValidationError(
      'Restated reports require an explicit recorded-through timestamp',
    );
  const recordedThrough = instant
    ? new Date(instant)
    : businessDate === today
      ? now
      : new Date(businessDate + 'T23:59:59.999+03:00');
  if (businessDate > today || recordedThrough > now)
    throw new ValidationError('Financial cutoffs cannot be in the future');
  const recordedDay = nairobiDate(recordedThrough);
  if (
    mode === 'AS_KNOWN_AT_TIME'
      ? recordedDay !== businessDate
      : recordedDay < businessDate
  )
    throw new ValidationError(
      'Recorded-through date does not match the selected reporting mode',
    );
  const cutoff: ReportCutoff = {
    businessDate,
    recordedThrough,
    mode,
    ...(allowHistorical && attributionMode ? { attributionMode } : {}),
  };
  return {
    cutoff,
    page: { page, limit, sort },
    filters: { propertyId, buildingId, unitId, bucket, search },
    scope: {
      ...(tenantId ? { tenantId } : {}),
      ...(leaseId ? { leaseId } : {}),
    },
  };
}

async function staff(req: Request, permission = Permission.ARREARS_READ) {
  const access = await authorizationService.getUserPermissions(req.user!.id);
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(Permission.ARREARS_READ) ||
    !access.permissions.includes(permission)
  )
    throw new ForbiddenError(
      'Arrears reporting requires administrator permission',
    );
  return access;
}

arrearsRouter.use('/finance/arrears', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
arrearsRouter.get(
  '/finance/arrears/summary',
  login,
  asyncHandler(async (req, res) => {
    const access = await staff(req);
    const report = reportQuery(req.query, true);
    res.json(
      await arrearsSummary(
        report.scope,
        report.cutoff,
        report.filters,
        access.permissions.includes(Permission.PAYMENT_UNALLOCATED_READ),
      ),
    );
  }),
);
arrearsRouter.get(
  '/finance/arrears',
  login,
  asyncHandler(async (req, res) => {
    await staff(req);
    const r = reportQuery(req.query, true);
    res.json(
      await arrearsRows(r.scope, r.cutoff, r.filters, r.page, 'charges'),
    );
  }),
);
arrearsRouter.get(
  '/finance/arrears/groups',
  login,
  asyncHandler(async (req, res) => {
    await staff(req);
    const r = reportQuery(req.query, true);
    const by = z.enum(dimensions).parse(req.query['by']);
    res.json(await arrearsRows(r.scope, r.cutoff, r.filters, r.page, by));
  }),
);
arrearsRouter.get(
  '/finance/arrears/integrity',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.ARREARS_INTEGRITY_READ);
    const r = reportQuery(req.query, true);
    res.json(
      await arrearsRows(r.scope, r.cutoff, r.filters, r.page, 'integrity'),
    );
  }),
);
arrearsRouter.get(
  '/finance/arrears/export',
  login,
  asyncHandler(async (req, res) => {
    const kind = z
      .enum(['charges', 'integrity', 'groups', 'watchlist'])
      .default('charges')
      .parse(req.query['kind']);
    const access = await staff(req, Permission.ARREARS_EXPORT);
    if (
      kind === 'integrity' &&
      !access.permissions.includes(Permission.ARREARS_INTEGRITY_READ)
    )
      throw new ForbiddenError();
    const r = reportQuery(req.query, kind !== 'watchlist');
    const reportKind =
      kind === 'groups' ? z.enum(dimensions).parse(req.query['by']) : kind;
    const page = { ...r.page, page: 1, limit: exportLimit };
    const { leaseId, ...watchlistScope } = r.scope;
    const result =
      reportKind === 'watchlist'
        ? await arrearsWatchlist(
            watchlistScope,
            r.cutoff,
            { ...r.filters, leaseId },
            page,
            z
              .enum([
                'GOOD_STANDING',
                'CURRENTLY_OVERDUE',
                'PERSISTENT_ARREARS',
                'UNDER_REVIEW',
              ])
              .optional()
              .parse(req.query['standing']),
            watchlistRepeat(req.query['repeated']),
            disputeStatusQuery.parse(req.query['disputeStatus']),
          )
        : await arrearsRows(r.scope, r.cutoff, r.filters, page, reportKind);
    if (result.total > exportLimit)
      throw new ValidationError(
        'Report exceeds 5,000 rows. Narrow the filters and retry.',
      );
    const generatedAt = new Date().toISOString();
    const metadata = {
      ...r.cutoff,
      recordedThrough: r.cutoff.recordedThrough.toISOString(),
      generatedAt,
    };
    const columns =
      kind === 'watchlist'
        ? [
            'tenantReference',
            'tenantName',
            'properties',
            'units',
            'leases',
            'standing',
            'disputeStatus',
            'validOutstanding',
            'validOverdue',
            'maximumOverdueDays',
            'lateMonths',
            'settledMonths',
            'repeatedLateSettlement',
          ]
        : kind === 'charges'
          ? [
              'reference',
              'leaseReference',
              'tenantReference',
              'tenantName',
              'property',
              'building',
              'unitReference',
              'dueDate',
              'daysOverdue',
              'bucket',
              'original',
              'adjustment',
              'adjusted',
              'allocated',
              'outstanding',
              'valid',
              'issues',
              'attribution',
              'leaseUnitFallback',
            ]
          : kind === 'integrity'
            ? [
                'kind',
                'reference',
                'propertyId',
                'leaseId',
                'signedAmount',
                'issues',
              ]
            : [
                'groupId',
                'label',
                'validOutstanding',
                'validOverdue',
                'notYetDue',
                'excludedOutstanding',
                'rawOutstanding',
                'excludedCount',
                'penaltyOutstanding',
              ];
    await auditService.log({
      actorType: ActorType.USER,
      userId: req.user!.id,
      requestId: req.id,
      action: 'ARREARS_EXPORTED',
      entity: 'ArrearsReport',
      metadata: {
        ...metadata,
        kind: reportKind,
        rows: result.total,
        ...r.scope,
      },
    });
    const amounts = new Set([
      'original',
      'adjustment',
      'adjusted',
      'allocated',
      'outstanding',
      'signedAmount',
      'validOutstanding',
      'validOverdue',
      'notYetDue',
      'excludedOutstanding',
      'rawOutstanding',
      'penaltyOutstanding',
    ]);
    const cell = (column: string, value: unknown) => {
      if (
        amounts.has(column) &&
        typeof value === 'string' &&
        /^-?\d+\.\d{2}$/.test(value)
      )
        return '"' + value + '"';
      return csvCell(
        Array.isArray(value)
          ? value.join('; ')
          : typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean'
            ? String(value)
            : null,
      );
    };
    const header = [...columns, ...Object.keys(metadata)];
    const lines = result.rows.map((row) => {
      const values: Record<string, unknown> = { ...row, ...metadata };
      return header.map((column) => cell(column, values[column])).join(',');
    });
    res
      .set({
        'X-Report-Business-Date': metadata.businessDate,
        'X-Report-Recorded-Through': metadata.recordedThrough,
        'X-Report-Mode': metadata.mode,
        'X-Report-Generated-At': generatedAt,
      })
      .attachment(`arrears-${reportKind}-${r.cutoff.businessDate}.csv`)
      .type('text/csv')
      .send([header.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n');
  }),
);

function scopedSummary(resource: 'tenant' | 'lease', performance = false) {
  return asyncHandler(async (req, res) => {
    const access = await authorizationService.getUserPermissions(req.user!.id);
    const admin = access.roles.includes(RoleName.ADMIN);
    if (
      !(admin
        ? access.permissions.includes(Permission.ARREARS_READ)
        : access.roles.includes(RoleName.TENANT) &&
          access.permissions.includes(Permission.FINANCIAL_SUMMARY_READ))
    )
      throw new ForbiddenError(
        'Financial access is outside your authorised scope',
      );
    const resourceId = id.parse(req.params['id']);
    const restriction = admin ? {} : { userId: req.user!.id };
    const existing =
      resource === 'tenant'
        ? await prisma.tenant.findFirst({
            where:
              resourceId === 'me'
                ? { userId: req.user!.id }
                : { id: resourceId, ...restriction },
            select: { id: true },
          })
        : await prisma.lease.findFirst({
            where: { id: resourceId, tenant: restriction },
            select: { id: true },
          });
    if (!existing)
      throw new NotFoundError(resource === 'tenant' ? 'Tenant' : 'Lease');
    const r = reportQuery(req.query);
    const scope = {
      ...(admin ? {} : { tenantUserId: req.user!.id }),
      ...(resource === 'tenant'
        ? { tenantId: existing.id }
        : { leaseId: existing.id }),
    };
    res
      .set('Cache-Control', 'no-store')
      .json(
        performance
          ? await paymentPerformance(scope, r.cutoff, r.page.page, r.page.limit)
          : await arrearsSummary(scope, r.cutoff, r.filters, false),
      );
  });
}
arrearsRouter.get(
  '/tenants/:id/financial-summary',
  login,
  scopedSummary('tenant'),
);
arrearsRouter.get(
  '/leases/:id/financial-summary/arrears',
  login,
  scopedSummary('lease'),
);

arrearsRouter.get(
  '/tenants/:id/payment-performance',
  login,
  scopedSummary('tenant', true),
);
arrearsRouter.get(
  '/leases/:id/payment-performance',
  login,
  scopedSummary('lease', true),
);
arrearsRouter.get(
  '/finance/payment-performance/summary',
  login,
  asyncHandler(async (req, res) => {
    await staff(req);
    const r = reportQuery(req.query);
    if (!r.scope.tenantId && !r.scope.leaseId)
      throw new ValidationError('Choose a tenant or lease');
    res
      .set('Cache-Control', 'no-store')
      .json(
        await paymentPerformance(r.scope, r.cutoff, r.page.page, r.page.limit),
      );
  }),
);

arrearsRouter.get(
  '/finance/arrears/watchlist',
  login,
  asyncHandler(async (req, res) => {
    await staff(req);
    const r = reportQuery(req.query);
    const standing = z
      .enum([
        'GOOD_STANDING',
        'CURRENTLY_OVERDUE',
        'PERSISTENT_ARREARS',
        'UNDER_REVIEW',
      ])
      .optional()
      .parse(req.query['standing']);
    const { leaseId, ...watchlistScope } = r.scope;
    res.json(
      await arrearsWatchlist(
        watchlistScope,
        r.cutoff,
        { ...r.filters, leaseId },
        r.page,
        standing,
        watchlistRepeat(req.query['repeated']),
        disputeStatusQuery.parse(req.query['disputeStatus']),
      ),
    );
  }),
);

arrearsRouter.get(
  '/finance/payment-performance/policies',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.PERFORMANCE_MANAGE);
    const r = reportQuery(req.query);
    const rows = await prisma.paymentPerformancePolicy.findMany({
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip: (r.page.page - 1) * r.page.limit,
      take: r.page.limit,
    });
    res
      .set('Cache-Control', 'no-store')
      .json({ rows, page: r.page.page, limit: r.page.limit });
  }),
);

arrearsRouter.post(
  '/finance/payment-performance/policies',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.PERFORMANCE_MANAGE);
    const input = z
      .object({
        windowMonths: z.number().int().min(1).max(24),
        lateThreshold: z.number().int().min(1).max(24),
      })
      .strict()
      .parse(req.body);
    if (input.lateThreshold > input.windowMonths)
      throw new ValidationError('Threshold cannot exceed the reporting window');
    const row = await transact(async (tx, clock) => {
      const policy = await tx.paymentPerformancePolicy.create({
        data: { id: randomUUID(), actorId: req.user!.id, ...input, ...clock },
      });
      await auditService.logInTransaction(tx, {
        actorType: ActorType.USER,
        userId: req.user!.id,
        requestId: req.id,
        action: 'PAYMENT_PERFORMANCE_POLICY_VERSION_CREATED',
        entity: 'PaymentPerformancePolicy',
        entityId: policy.id,
        newValues: input,
      });
      return policy;
    });
    res.status(201).json(row);
  }),
);

arrearsRouter.get(
  '/finance/payment-performance/reviews/:id',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.PERFORMANCE_MANAGE);
    const r = reportQuery(req.query);
    const rentChargeId = id.parse(req.params['id']);
    const rows = await prisma.paymentPerformanceReview.findMany({
      where: {
        rentChargeId,
        effectiveDate: { lte: new Date(r.cutoff.businessDate) },
        recordedAt: { lte: r.cutoff.recordedThrough },
      },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      skip: (r.page.page - 1) * r.page.limit,
      take: r.page.limit,
    });
    res
      .set('Cache-Control', 'no-store')
      .json({ rows, page: r.page.page, limit: r.page.limit });
  }),
);

arrearsRouter.post(
  '/finance/payment-performance/reviews/:id',
  login,
  asyncHandler(async (req, res) => {
    await staff(req, Permission.PERFORMANCE_MANAGE);
    const rentChargeId = id.parse(req.params['id']);
    const input = z
      .object({
        status: z.enum(['UNDER_REVIEW', 'RESOLVED']),
        note: z.string().trim().min(5).max(500),
      })
      .strict()
      .parse(req.body);
    const row = await transact(async (tx, clock) => {
      if (
        !(await tx.rentCharge.findFirst({
          where: { id: rentChargeId, status: 'POSTED' },
          select: { id: true },
        }))
      )
        throw new NotFoundError('Posted rent charge');
      const review = await tx.paymentPerformanceReview.create({
        data: {
          id: randomUUID(),
          actorId: req.user!.id,
          rentChargeId,
          ...input,
          ...clock,
        },
      });
      await auditService.logInTransaction(tx, {
        actorType: ActorType.USER,
        userId: req.user!.id,
        requestId: req.id,
        action: 'PAYMENT_PERFORMANCE_REVIEW_RECORDED',
        entity: 'PaymentPerformanceReview',
        entityId: review.id,
        newValues: { rentChargeId, status: input.status },
      });
      return review;
    });
    res.status(201).json(row);
  }),
);

function watchlistRepeat(value: unknown) {
  return z
    .enum(['true', 'false'])
    .transform((input) => input === 'true')
    .optional()
    .parse(value);
}
