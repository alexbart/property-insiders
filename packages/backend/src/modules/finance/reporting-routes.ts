import { attributionModes } from './historical-attribution';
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
  financialDashboard,
  propertyStatement,
  type Window,
} from './reporting-read';

const id = z.string().min(1).max(64);
const filters = z.object({ buildingId: id.optional(), unitId: id.optional() });
const paging = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const cutoffQuery = z.object({
  attributionMode: z.enum(attributionModes).default('CURRENT_ASSOCIATION'),
  endDate: z.string().date().optional(),
  mode: z
    .enum(['AS_KNOWN_AT_TIME', 'RESTATED_AS_OF_RECORDED_THROUGH'])
    .default('AS_KNOWN_AT_TIME'),
  recordedThrough: z.string().datetime({ offset: true }).optional(),
});
const statementQuery = cutoffQuery.merge(filters).merge(paging).extend({
  startDate: z.string().date(),
  endDate: z.string().date(),
});
function dayEnd(date: string) {
  return new Date(date + 'T23:59:59.999+03:00');
}
function closingCutoff(input: z.infer<typeof cutoffQuery>) {
  const now = new Date();
  const today = nairobiDate(now);
  const businessDate = input.endDate ?? today;
  const recordedThrough = input.recordedThrough
    ? new Date(input.recordedThrough)
    : businessDate === today
      ? now
      : dayEnd(businessDate);
  if (businessDate > today || recordedThrough > now) {
    throw new ValidationError('Financial cutoffs cannot be in the future');
  }
  const recordedDay = nairobiDate(recordedThrough);
  if (
    input.mode === 'AS_KNOWN_AT_TIME'
      ? recordedDay !== businessDate
      : !input.recordedThrough || recordedDay < businessDate
  ) {
    throw new ValidationError(
      'Recorded-through timestamp does not match the reporting mode',
    );
  }
  return { businessDate, recordedThrough };
}
function statementWindow(input: z.infer<typeof statementQuery>): Window {
  const start = new Date(input.startDate);
  if (input.startDate > input.endDate || input.startDate < '1900-01-02') {
    throw new ValidationError('Choose a valid statement start and end date');
  }
  start.setUTCDate(start.getUTCDate() - 1);
  const openingDate = start.toISOString().slice(0, 10);
  const closing = closingCutoff(input);
  return {
    closing,
    mode: input.mode,
    attributionMode: input.attributionMode,
    opening: {
      businessDate: openingDate,
      recordedThrough:
        input.mode === 'AS_KNOWN_AT_TIME'
          ? dayEnd(openingDate)
          : closing.recordedThrough,
    },
  };
}

async function requireAdmin(req: Request, ...permissions: Permission[]) {
  const access = await authorizationService.getUserPermissions(req.user!.id);
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !permissions.every((permission) => access.permissions.includes(permission))
  ) {
    throw new ForbiddenError(
      'Internal reporting requires administrator permission',
    );
  }
}
const login = asyncHandler(authenticate);
const exportLimit = 5000;
export const reportingRouter = Router();
reportingRouter.use(
  ['/finance/dashboard', '/finance/statements'],
  (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  },
);
reportingRouter.get(
  '/finance/reporting/options',
  login,
  asyncHandler(async (req, res) => {
    const access = await authorizationService.getUserPermissions(req.user!.id);
    if (
      !access.roles.includes(RoleName.ADMIN) ||
      !access.permissions.some(
        (permission) =>
          permission === Permission.FINANCIAL_DASHBOARD_READ ||
          permission === Permission.FINANCIAL_STATEMENT_READ,
      )
    ) {
      throw new ForbiddenError(
        'Internal reporting requires administrator permission',
      );
    }
    const { propertyId, search } = z
      .object({
        propertyId: id.optional(),
        search: z.string().trim().max(80).optional(),
      })
      .parse(req.query);
    const literal = search?.replace(/[\\%_]/g, '\\$&');
    const [properties, buildings, units] = await Promise.all([
      prisma.property.findMany({
        where: literal
          ? { name: { contains: literal, mode: 'insensitive' } }
          : {},
        select: { id: true, name: true, reference: true },
        take: 100,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      propertyId
        ? prisma.building.findMany({
            where: { propertyId },
            select: { id: true, name: true },
            take: 100,
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
          })
        : [],
      propertyId
        ? prisma.unit.findMany({
            where: { propertyId },
            select: { id: true, reference: true, buildingId: true },
            take: 100,
            orderBy: [{ reference: 'asc' }, { id: 'asc' }],
          })
        : [],
    ]);
    res.set('Cache-Control', 'no-store').json({ properties, buildings, units });
  }),
);
reportingRouter.get(
  '/finance/dashboard',
  login,
  asyncHandler(async (req, res) => {
    await requireAdmin(req, Permission.FINANCIAL_DASHBOARD_READ);
    const query = cutoffQuery
      .merge(filters)
      .extend({ propertyId: id.optional() })
      .parse(req.query);
    const { propertyId, buildingId, unitId, mode } = query;
    const scope = {
      ...(propertyId ? { propertyId } : {}),
      ...(buildingId ? { buildingId } : {}),
      ...(unitId ? { unitId } : {}),
    };
    res.json({
      ...(await financialDashboard(
        closingCutoff(query),
        scope,
        query.attributionMode,
      )),
      mode,
    });
  }),
);
reportingRouter.get(
  '/finance/statements/properties',
  login,
  asyncHandler(async (req, res) => {
    await requireAdmin(req, Permission.FINANCIAL_STATEMENT_READ);
    const { page, limit, search } = paging
      .extend({ search: z.string().trim().max(80).optional() })
      .parse(req.query);
    const literal = search?.replace(/[\\%_]/g, '\\$&');
    const where = literal
      ? {
          OR: [
            { name: { contains: literal, mode: 'insensitive' as const } },
            { reference: { contains: literal, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const [rows, total] = await prisma.$transaction([
      prisma.property.findMany({
        where,
        select: { id: true, name: true, reference: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.property.count({ where }),
    ]);
    res.json({ rows, total, page, limit });
  }),
);

function statement(view: 'summary' | 'lines' | 'export') {
  return asyncHandler(async (req, res) => {
    await requireAdmin(
      req,
      Permission.FINANCIAL_STATEMENT_READ,
      ...(view === 'export' ? [Permission.FINANCIAL_STATEMENT_EXPORT] : []),
    );
    const input = statementQuery.parse(req.query);
    const propertyId = id.parse(req.params['id']);
    const scope = {
      propertyId,
      ...(input.buildingId ? { buildingId: input.buildingId } : {}),
      ...(input.unitId ? { unitId: input.unitId } : {}),
    };
    const result = await propertyStatement(
      scope,
      statementWindow(input),
      view === 'lines' ? input.page : 1,
      view === 'export' ? exportLimit : view === 'lines' ? input.limit : 0,
    );
    if (!result) throw new NotFoundError('Property');
    if (view !== 'export') {
      res.json({
        ...result,
        startDate: input.startDate,
        endDate: input.endDate,
      });
      return;
    }
    if (result.total > exportLimit) {
      throw new ValidationError(
        'Statement exceeds 5,000 rows. Narrow the dates or location.',
      );
    }
    const metadata = {
      ...scope,
      startDate: input.startDate,
      endDate: input.endDate,
      mode: result.mode,
      attributionMode: result.attribution.mode,
      attributionRecordedThrough:
        result.attribution.recordedThrough.toISOString(),
      openingRecordedThrough: result.opening.recordedThrough.toISOString(),
      closingRecordedThrough: result.closing.recordedThrough.toISOString(),
      generatedAt: result.generatedAt.toISOString(),
    };
    await auditService.log({
      actorType: ActorType.USER,
      userId: req.user!.id,
      requestId: req.id,
      action: 'FINANCIAL_STATEMENT_EXPORTED',
      entity: 'Property',
      entityId: propertyId,
      metadata: { ...metadata, rows: result.total },
    });
    const quotedAmount = (value: string) =>
      /^-?\d+\.\d{2}$/.test(value) ? '"' + value + '"' : csvCell(value);
    const columns = [
      'section',
      'kind',
      'label',
      'amountKes',
      'reference',
      'effectiveDate',
      'recordedAt',
      'lateRecorded',
      'unitId',
      'buildingId',
      'warnings',
      'metadataValue',
    ] as const;
    type CsvRow = Partial<Record<(typeof columns)[number], string | null>>;
    const rows: CsvRow[] = [
      ...Object.entries({
        property: result.property.name,
        propertyReference: result.property.reference,
        ...metadata,
      }).map(([label, value]) => ({
        section: 'metadata',
        label,
        metadataValue: value,
      })),
      ...result.totals.flatMap(({ kind, ...amounts }) =>
        Object.entries(amounts).map(([label, value]) => ({
          section: 'balance',
          kind,
          label,
          amountKes: value,
        })),
      ),
      ...result.warnings.map((warning) => ({
        section: 'warning',
        label: warning.code + ' (' + warning.count + ')',
        amountKes: warning.signedOutstanding,
      })),
      ...result.rows.map((line) => ({
        section: 'movement',
        kind: line.kind,
        label: line.type,
        amountKes: line.impact,
        reference: line.reference,
        effectiveDate: line.effectiveDate,
        recordedAt: line.recordedAt,
        lateRecorded: String(line.lateRecorded),
        unitId: line.unitId,
        buildingId: line.buildingId,
        warnings: line.warnings.join(' | '),
      })),
    ];
    const lines = rows.map((row) =>
      columns
        .map((column) => {
          const value = row[column] ?? null;
          return column === 'amountKes' && value !== null
            ? quotedAmount(value)
            : csvCell(value);
        })
        .join(','),
    );
    res
      .attachment('property-statement-' + input.endDate + '.csv')
      .type('text/csv')
      .send([columns.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n');
  });
}
reportingRouter.get(
  '/finance/statements/properties/:id',
  login,
  statement('summary'),
);
reportingRouter.get(
  '/finance/statements/properties/:id/lines',
  login,
  statement('lines'),
);
reportingRouter.get(
  '/finance/statements/properties/:id/export',
  login,
  statement('export'),
);
