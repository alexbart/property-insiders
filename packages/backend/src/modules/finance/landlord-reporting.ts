import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { asyncHandler } from '@middleware/async-handler';
import { authenticate } from '@middleware/authenticate';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@middleware/error-handler';
import { auditService } from '@modules/audit/audit.service';
import { csvCell } from '@modules/portfolio/portfolio-export';
import { authorizationService } from '@security/authorization-service';
import { Permission, RoleName } from '@security/permissions';
import {
  grantFields,
  matchingFinancialGrant,
} from '../landlord-grants/grant-service';
import { landlordRentAmounts } from './arrears-read';
import { transact, type Tx } from './finance-posting';
import { verifiedAttributionJoin } from './historical-attribution';
import { moneyString } from './money';

const root = '/landlord/finance';
const controls = '/admin/landlord-disclosure';
const login = asyncHandler(authenticate);
const id = z.string().min(1).max(64);
type Field = (typeof grantFields)[number];
type Action = 'dashboard' | 'statements' | 'export';
const unavailable = () => new NotFoundError('Financial report');
const incomplete = () =>
  new ConflictError(
    'Financial activity is unavailable for the selected period',
  );
const enabled = () =>
  process.env['LANDLORD_FINANCIAL_REPORTING_ENABLED'] === 'true';
const date = (value: Date) => value.toISOString().slice(0, 10);
const query = z
  .object({
    startDate: z.string().date(),
    endDate: z.string().date(),
    fields: z
      .string()
      .transform((value) => value.split(','))
      .pipe(
        z
          .array(z.enum(grantFields))
          .min(1)
          .max(grantFields.length)
          .refine((fields) => new Set(fields).size === fields.length),
      ),
    mode: z
      .enum(['AS_KNOWN_AT_TIME', 'RESTATED_AS_OF_RECORDED_THROUGH'])
      .default('AS_KNOWN_AT_TIME'),
    recordedThrough: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
type ReportRequest = z.infer<typeof query>;
type ReportPeriod = Pick<ReportRequest, 'startDate' | 'endDate'>;

export async function revision(tx: Tx, lock = false) {
  const [state] = await tx.$queryRaw<Array<{ revision: bigint }>>(Prisma.sql`
    SELECT revision FROM landlord_disclosure_revision WHERE id=1 ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}
  `);
  return state!.revision;
}
async function verifiedIdentity(tx: Tx, userId: string, now: Date) {
  const landlord = await tx.landlord.findFirst({
    where: { userId, status: 'ACTIVE' },
    select: {
      id: true,
      type: true,
      financialIdentityRevision: true,
      user: {
        select: {
          supabaseId: true,
          status: true,
          userRoles: {
            where: { role: { name: RoleName.LANDLORD } },
            select: { roleId: true },
          },
        },
      },
    },
  });
  if (
    !landlord?.user ||
    landlord.user.status !== 'ACTIVE' ||
    !landlord.user.userRoles.length
  )
    throw unavailable();
  const proof = await tx.landlordDisclosureIdentity.findFirst({
    where: {
      landlordId: landlord.id,
      userId,
      authIdentity: landlord.user.supabaseId,
      identityRevision: landlord.financialIdentityRevision,
      method:
        landlord.type === 'CORPORATE'
          ? 'CORPORATE_AUTHORITY'
          : 'INDIVIDUAL_IDENTITY',
      recordedAt: { lte: now },
    },
    select: { id: true },
  });
  if (!proof) throw unavailable();
  return landlord.id;
}
async function entitlement(
  tx: Tx,
  userId: string,
  propertyId: string,
  request: ReportRequest,
  action: Action,
  now: Date,
  grantId?: string,
) {
  const landlordId = await verifiedIdentity(tx, userId, now);
  const match = await matchingFinancialGrant(
    tx,
    {
      userId,
      landlordId,
      propertyId,
      reportStart: request.startDate,
      reportEnd: request.endDate,
      fields: request.fields,
      action,
    },
    now,
    grantId,
  );
  if (!match) throw unavailable();
  return match.id;
}

function window(input: ReportRequest, now: Date) {
  const today = nairobiDate(now);
  if (
    input.startDate > input.endDate ||
    input.endDate > today ||
    new Date(input.endDate).getTime() - new Date(input.startDate).getTime() >
      366 * 86400000
  )
    throw new ValidationError(
      'Select a valid reporting period of up to 367 days',
    );
  const recordedThrough = input.recordedThrough
    ? new Date(input.recordedThrough)
    : input.endDate === today
      ? now
      : new Date(input.endDate + 'T23:59:59.999+03:00');
  if (
    recordedThrough > now ||
    (input.mode === 'AS_KNOWN_AT_TIME'
      ? nairobiDate(recordedThrough) !== input.endDate
      : !input.recordedThrough || nairobiDate(recordedThrough) < input.endDate)
  )
    throw new ValidationError('Invalid recorded-through cutoff');
  return { businessDate: input.endDate, recordedThrough };
}

async function resolveDisclosureScope(
  tx: Tx,
  input: ReportPeriod,
  propertyId: string,
  through: Date,
  ledgerThrough = through,
  includeExceptions = false,
) {
  const [scope] = await tx.$queryRaw<
    Array<{
      blocked: boolean;
      chargeIds: string[];
      exceptions: Array<{ id: string; status: string }>;
    }>
  >(Prisma.sql`
    WITH tracking AS (
      SELECT min(finished_at) AS started_at FROM "_prisma_migrations"
      WHERE migration_name='20261201010000_add_historical_rent_attribution'
        AND finished_at IS NOT NULL AND rolled_back_at IS NULL
    ), eligible_period AS (
      SELECT c.id, CASE WHEN historical.status='VERIFIED_REVIEW' AND approved.review_id IS NULL
        THEN 'INDEPENDENT_APPROVAL_REQUIRED' ELSE historical.status END AS status, CASE
        WHEN historical.status='VERIFIED_POSTING_SNAPSHOT' AND NOT EXISTS (
          SELECT 1 FROM unit_attribution_changes ch
          WHERE ch.unit_id=snapshot.unit_id AND ch.recorded_at>=snapshot.captured_at
            AND ch.recorded_at<=${through.toISOString()}::timestamptz
            AND ch.changed_on BETWEEN c.period_start AND c.period_end
        ) THEN historical.property_id
        WHEN historical.status='VERIFIED_REVIEW' AND approved.review_id IS NOT NULL THEN historical.property_id
        END AS supported_property,
        CASE WHEN origin.property_id IS NULL OR EXISTS (
          SELECT 1 FROM rent_attribution_reviews r WHERE r.rent_charge_id=c.id
          AND r.recorded_at<=${through.toISOString()}::timestamptz
          AND r.unit_id IS NOT NULL AND r.unit_id<>origin.unit_id
        ) THEN true
          ELSE origin.property_id=${propertyId}
            OR EXISTS (
              SELECT 1 FROM unit_attribution_changes ch WHERE ch.unit_id=origin.unit_id
                AND ch.recorded_at<=${through.toISOString()}::timestamptz
                AND ch.changed_on BETWEEN c.period_start AND c.period_end
                AND ${propertyId} IN (ch.prior_property_id,ch.next_property_id)
            )
            OR EXISTS (
              SELECT 1 FROM rent_attribution_reviews r WHERE r.rent_charge_id=c.id
                AND r.recorded_at<=${through.toISOString()}::timestamptz AND r.property_id=${propertyId}
            ) END AS possibly_relevant
      FROM rent_charges c
      CROSS JOIN tracking
      ${verifiedAttributionJoin({ mode: 'VERIFIED_HISTORICAL', recordedThrough: through })}
      LEFT JOIN landlord_attribution_approvals approved ON approved.review_id=verified_review.id
        AND approved.recorded_at<=${through.toISOString()}::timestamptz
      LEFT JOIN units tracked ON tracked.id=c.billed_unit_id
      LEFT JOIN LATERAL (
        SELECT ch.prior_property_id FROM unit_attribution_changes ch
        WHERE ch.unit_id=tracked.id AND ch.changed_on>=c.period_start
          AND ch.recorded_at<=${through.toISOString()}::timestamptz
        ORDER BY ch.recorded_at,ch.id LIMIT 1
      ) first_change ON true
      LEFT JOIN LATERAL (
        SELECT CASE
          WHEN snapshot.rent_charge_id IS NOT NULL AND NOT snapshot.requires_review
            THEN snapshot.unit_id
          WHEN tracking.started_at <= (c.period_start::timestamp AT TIME ZONE 'Africa/Nairobi')
            AND tracked.created_at <= (c.period_start::timestamp AT TIME ZONE 'Africa/Nairobi' AT TIME ZONE 'UTC')
            THEN tracked.id
        END AS unit_id,
        CASE
          WHEN snapshot.rent_charge_id IS NOT NULL AND NOT snapshot.requires_review
            THEN snapshot.property_id
          WHEN tracking.started_at <= (c.period_start::timestamp AT TIME ZONE 'Africa/Nairobi')
            AND tracked.created_at <= (c.period_start::timestamp AT TIME ZONE 'Africa/Nairobi' AT TIME ZONE 'UTC')
            THEN coalesce(first_change.prior_property_id,snapshot.property_id)
        END AS property_id
      ) origin ON true
      WHERE c.status='POSTED' AND c.posted_at<= (${ledgerThrough.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND c.recorded_at<=${ledgerThrough.toISOString()}::timestamptz
        AND c.period_start>=${input.startDate}::date AND c.period_end<=${input.endDate}::date
        AND c.effective_date BETWEEN ${input.startDate}::date AND ${input.endDate}::date
    )
    SELECT coalesce(bool_or(supported_property IS NULL AND possibly_relevant),false) AS blocked,
      coalesce(array_agg(id ORDER BY id) FILTER (WHERE supported_property=${propertyId}),ARRAY[]::text[]) AS "chargeIds",
      ${
        includeExceptions
          ? Prisma.sql`coalesce((SELECT jsonb_agg(issue ORDER BY id) FROM (
        SELECT id, status FROM eligible_period WHERE supported_property IS NULL AND possibly_relevant
        ORDER BY id LIMIT 100
      ) issue),'[]')`
          : Prisma.sql`'[]'::jsonb`
      } AS exceptions
    FROM eligible_period
  `);
  return scope!;
}

export async function disclosureScope(
  tx: Tx,
  input: ReportPeriod,
  propertyId: string,
  through: Date,
  ledgerThrough = through,
) {
  const scope = await resolveDisclosureScope(
    tx,
    input,
    propertyId,
    through,
    ledgerThrough,
  );
  if (scope.blocked) throw incomplete();
  return scope.chargeIds;
}

export type LandlordActivity = {
  label:
    | 'Entitled-period financial activity'
    | 'Historical entitled-period financial activity';
  property: { name: string; reference: string };
  startDate: string;
  endDate: string;
  mode: ReportRequest['mode'];
  businessDate: string;
  recordedThrough: string;
  attributionRecordedThrough: string;
  generatedAt: string;
  amounts: Partial<Record<Field, string>>;
  currency: 'KES';
};
export function activityCsv(report: LandlordActivity) {
  const rows = [
    ['Property', report.property.name],
    ['Property reference', report.property.reference],
    ['Report', report.label],
    ['Start date', report.startDate],
    ['End date', report.endDate],
    ['Business date', report.businessDate],
    ['Historical mode', report.mode],
    ['Recorded through', report.recordedThrough],
    ['Attribution recorded through', report.attributionRecordedThrough],
    ['Generated at', report.generatedAt],
    ['Currency', report.currency],
  ];
  const safe = rows.map((row) => row.map(csvCell).join(','));
  for (const [field, amount] of Object.entries(report.amounts)) {
    safe.push(
      csvCell(field) +
        ',' +
        (/^-?\d+\.\d{2}$/.test(amount) ? '"' + amount + '"' : csvCell(amount)),
    );
  }
  return ['"Field","Value"', ...safe].join('\r\n') + '\r\n';
}

export const landlordReportingRouter = Router();
landlordReportingRouter.use([root, controls], (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
landlordReportingRouter.use(root, (_req, _res, next) => {
  if (!enabled()) return next(unavailable());
  next();
});
landlordReportingRouter.get(
  root + '/properties',
  login,
  asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const rows = await prisma.$transaction(async (tx) => {
      await revision(tx, true);
      const now = new Date();
      const landlordId = await verifiedIdentity(tx, userId, now);
      const candidates = await tx.landlordFinancialGrant.findMany({
        where: {
          userId,
          landlordId,
          expiresAt: { gt: now },
          events: {
            some: { kind: 'ISSUED' },
            none: { kind: { not: 'ISSUED' } },
          },
        },
        orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: {
          id: true,
          reportStart: true,
          reportEnd: true,
          fields: true,
          dashboard: true,
          statements: true,
          export: true,
          property: { select: { id: true, name: true, reference: true } },
        },
      });
      const eligible = [];
      for (const item of candidates) {
        const end =
          date(item.reportEnd) < nairobiDate(now)
            ? date(item.reportEnd)
            : nairobiDate(now);
        const start = date(item.reportStart);
        const fields = grantFields.filter((field) =>
          item.fields.includes(field),
        );
        if (
          await matchingFinancialGrant(
            tx,
            {
              userId,
              landlordId,
              propertyId: item.property.id,
              reportStart: start,
              reportEnd: end,
              fields,
              action: item.statements ? 'statements' : 'dashboard',
            },
            now,
            item.id,
          )
        )
          eligible.push({
            property: item.property,
            startDate: start,
            endDate: end,
            fields,
            dashboard: item.dashboard,
            statements: item.statements,
            export: item.export,
          });
      }
      return eligible;
    });
    res.json({ rows });
  }),
);

function activity(action: Action) {
  return asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const propertyId = id.parse(req.params['id']);
    const input = query.parse(req.query);
    const now = new Date();
    const cutoff = window(input, now);
    const prepared = await prisma.$transaction(
      async (tx) => {
        const version = await revision(tx);
        const grantId = await entitlement(
          tx,
          userId,
          propertyId,
          input,
          action,
          now,
        );
        const property = await tx.property.findUnique({
          where: { id: propertyId },
          select: { name: true, reference: true },
        });
        if (!property) throw unavailable();
        const chargeIds = await disclosureScope(
          tx,
          input,
          propertyId,
          cutoff.recordedThrough,
        );
        await disclosureScope(tx, input, propertyId, now);
        const current = await disclosureScope(
          tx,
          input,
          propertyId,
          now,
          cutoff.recordedThrough,
        );
        if (
          chargeIds.length !== current.length ||
          chargeIds.some((chargeId, index) => chargeId !== current[index])
        ) {
          throw incomplete();
        }
        const [totals] = await tx.$queryRaw<Array<Record<Field, string>>>(
          landlordRentAmounts(cutoff, chargeIds, input.startDate),
        );
        const amounts: LandlordActivity['amounts'] = {};
        for (const field of input.fields)
          amounts[field] = moneyString(totals![field]);
        const report: LandlordActivity = {
          label: 'Entitled-period financial activity',
          property,
          startDate: input.startDate,
          endDate: input.endDate,
          mode: input.mode,
          businessDate: cutoff.businessDate,
          recordedThrough: cutoff.recordedThrough.toISOString(),
          attributionRecordedThrough: cutoff.recordedThrough.toISOString(),
          generatedAt: now.toISOString(),
          amounts,
          currency: 'KES',
        };
        return { version, grantId, report };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const payload =
      action === 'export'
        ? activityCsv(prepared.report)
        : JSON.stringify(prepared.report);
    await prisma.$transaction(
      async (tx) => {
        const version = await revision(tx, true);
        await entitlement(
          tx,
          userId,
          propertyId,
          input,
          action,
          new Date(),
          prepared.grantId,
        );
        if (!enabled()) throw unavailable();
        if (version !== prepared.version) throw incomplete();
        await auditService.logInTransaction(tx, {
          userId,
          requestId: req.id,
          action:
            action === 'export'
              ? 'LANDLORD_STATEMENT_EXPORTED'
              : 'LANDLORD_ACTIVITY_VIEWED',
          entity: 'Property',
          entityId: propertyId,
          metadata: {
            grantId: prepared.grantId,
            fields: input.fields,
            reportAction: action,
            startDate: input.startDate,
            endDate: input.endDate,
            recordedThrough: prepared.report.recordedThrough,
            attributionRecordedThrough:
              prepared.report.attributionRecordedThrough,
            outcome: 'AUTHORISED',
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    if (action === 'export')
      res
        .attachment('entitled-period-activity.csv')
        .type('text/csv')
        .send(payload);
    else res.type('application/json').send(payload);
  });
}
landlordReportingRouter.get(
  root + '/properties/:id/dashboard',
  login,
  activity('dashboard'),
);
landlordReportingRouter.get(
  root + '/properties/:id/statement',
  login,
  activity('statements'),
);
landlordReportingRouter.get(
  root + '/properties/:id/export',
  login,
  activity('export'),
);

async function admin(tx: Tx, req: Request) {
  const access = await authorizationService.getUserPermissionsInTransaction(
    tx,
    req.user!.id,
  );
  if (
    !access.roles.includes(RoleName.ADMIN) ||
    !access.permissions.includes(Permission.LANDLORD_DISCLOSURE_APPROVE)
  )
    throw new ForbiddenError();
}
landlordReportingRouter.get(
  controls + '/properties/:id/exceptions',
  login,
  asyncHandler(async (req, res) => {
    const propertyId = id.parse(req.params['id']);
    const period = z
      .object({ startDate: z.string().date(), endDate: z.string().date() })
      .strict()
      .parse(req.query);
    const now = new Date();
    window(
      {
        ...period,
        fields: ['RENT_BILLED'],
        mode: 'RESTATED_AS_OF_RECORDED_THROUGH',
        recordedThrough: now.toISOString(),
      },
      now,
    );
    const result = await prisma.$transaction(async (tx) => {
      await admin(tx, req);
      if (
        !(await tx.property.findUnique({
          where: { id: propertyId },
          select: { id: true },
        }))
      )
        throw new NotFoundError('Property');
      return resolveDisclosureScope(tx, period, propertyId, now, now, true);
    });
    res.json({
      ...period,
      recordedThrough: now.toISOString(),
      blocked: result.blocked,
      rows: result.exceptions,
    });
  }),
);

const evidence = z.string().trim().min(10).max(500);
landlordReportingRouter.post(
  controls + '/identities/:id',
  login,
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        userId: id,
        identityRevision: z.number().int().nonnegative(),
        evidenceReference: evidence,
        method: z.enum(['INDIVIDUAL_IDENTITY', 'CORPORATE_AUTHORITY']),
      })
      .strict()
      .parse(req.body);
    const landlordId = id.parse(req.params['id']);
    await transact(async (tx, clock) => {
      await admin(tx, req);
      const landlord = await tx.landlord.findUnique({
        where: { id: landlordId },
        select: {
          type: true,
          status: true,
          financialIdentityRevision: true,
          user: { select: { id: true, supabaseId: true, status: true } },
        },
      });
      if (
        !landlord?.user ||
        landlord.user.id !== input.userId ||
        landlord.user.status !== 'ACTIVE' ||
        landlord.status !== 'ACTIVE' ||
        req.user!.id === input.userId ||
        landlord.financialIdentityRevision !== input.identityRevision ||
        input.method !==
          (landlord.type === 'CORPORATE'
            ? 'CORPORATE_AUTHORITY'
            : 'INDIVIDUAL_IDENTITY')
      )
        throw new ConflictError(
          'The reviewed identity no longer matches the landlord account',
        );
      const record = await tx.landlordDisclosureIdentity.create({
        data: {
          ...input,
          landlordId,
          id: randomUUID(),
          authIdentity: landlord.user.supabaseId,
          verifiedBy: req.user!.id,
          recordedAt: clock.recordedAt,
        },
      });
      await auditService.logInTransaction(tx, {
        userId: req.user!.id,
        requestId: req.id,
        action: 'LANDLORD_DISCLOSURE_IDENTITY_VERIFIED',
        entity: 'Landlord',
        entityId: landlordId,
        metadata: { identityReviewId: record.id },
      });
    });
    res.status(201).end();
  }),
);
landlordReportingRouter.post(
  controls + '/attribution/:id',
  login,
  asyncHandler(async (req, res) => {
    const input = z
      .object({ evidenceProvenance: evidence, justification: evidence })
      .strict()
      .parse(req.body);
    const reviewId = id.parse(req.params['id']);
    await transact(async (tx, clock) => {
      await admin(tx, req);
      const review = await tx.rentAttributionReview.findFirst({
        where: { id: reviewId, decision: 'VERIFIED', successor: null },
      });
      if (!review)
        throw new ConflictError(
          'Select the current verified attribution review',
        );
      if (review.actorId === req.user!.id)
        throw new ForbiddenError(
          'The attribution reviewer cannot approve the exception',
        );
      await tx.landlordAttributionApproval.create({
        data: {
          ...input,
          reviewId,
          approvedBy: req.user!.id,
          recordedAt: clock.recordedAt,
        },
      });
      await auditService.logInTransaction(tx, {
        userId: req.user!.id,
        requestId: req.id,
        action: 'LANDLORD_ATTRIBUTION_EXCEPTION_APPROVED',
        entity: 'RentAttributionReview',
        entityId: reviewId,
        metadata: { rentChargeId: review.rentChargeId },
      });
    });
    res.status(201).end();
  }),
);
