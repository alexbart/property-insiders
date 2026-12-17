import {
  attributionDefault,
  verifiedAttributionJoin,
  type AttributionMode,
} from './historical-attribution';
import {
  disputeSummary,
  performancePolicy,
  type DisputeStatus,
  performanceProjection,
} from './payment-performance-read';
import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import {
  financialProjection,
  organisationWide,
  type Cutoff,
  type FinancialScope,
} from './finance-read';
import { moneyString } from './money';

export const buckets = [
  'NOT_YET_DUE',
  'DAYS_1_30',
  'DAYS_31_60',
  'DAYS_61_90',
  'DAYS_91_PLUS',
] as const;
export const dimensions = [
  'property',
  'building',
  'unit',
  'tenant',
  'lease',
] as const;
export type ReportCutoff = Cutoff & {
  attributionMode?: AttributionMode | undefined;
  mode: 'AS_KNOWN_AT_TIME' | 'RESTATED_AS_OF_RECORDED_THROUGH';
};
export type Filters = {
  leaseId?: string | undefined;
  propertyId?: string | undefined;
  buildingId?: string | undefined;
  unitId?: string | undefined;
  bucket?: (typeof buckets)[number] | undefined;
  search?: string | undefined;
};
export type Page = { page: number; limit: number; sort: 'due' | 'balance' };

export function fullPortfolio(scope: FinancialScope, q: Filters) {
  return organisationWide(scope) && !Object.values(q).some(Boolean);
}

export function projection(
  scope: FinancialScope,
  cutoff: Cutoff & { attributionMode?: AttributionMode | undefined },
  q: Filters,
  rentFilter = Prisma.empty,
  activityStart?: string,
) {
  const mode = cutoff.attributionMode ?? attributionDefault;
  const historical = mode === 'VERIFIED_HISTORICAL';
  const selectedUnit = historical
    ? Prisma.sql`historical.unit_id`
    : Prisma.sql`u.id`;
  const selectedProperty = historical
    ? Prisma.sql`historical.property_id`
    : Prisma.sql`u.property_id`;
  const selectedBuilding = historical
    ? Prisma.sql`historical.building_id`
    : Prisma.sql`u.building_id`;
  const search = q.search?.replace(/[\\%_]/g, '\\$&');
  const recorded = cutoff.recordedThrough.toISOString();
  return Prisma.sql`
    ${financialProjection(scope, cutoff, rentFilter, activityStart)},
    penalty_by_rent AS (
      SELECT pe.rent_charge_id, sum(n.outstanding) AS total FROM obligation_balances n
      JOIN penalty pe ON pe.id=n.id WHERE n.kind='PENALTY' GROUP BY pe.rent_charge_id
    ),
    reversal_risk AS (
      SELECT DISTINCT x.rent_charge_id FROM net_allocations x JOIN income p ON p.id=x.payment_id
      LEFT JOIN applicable_reversals r ON r.allocation_id=x.id WHERE x.rent_charge_id IS NOT NULL
        AND (x.net<0 OR (r.id IS NOT NULL AND r.amount_minor<>x.allocated_amount_minor)
          OR (p.status='REVERSED' AND x.net<>0))
    ),
    attributed AS (
      SELECT b.*, l.reference AS "leaseReference", l.tenant_id AS "tenantId", l.unit_id AS "leaseUnitId",
        t.reference AS "tenantReference", concat_ws(' ', t.first_name, t.last_name) AS "tenantName",
        ${selectedUnit} AS "unitId", u.reference AS "unitReference", ${selectedProperty} AS "propertyId",
        p.name AS property, ${selectedBuilding} AS "buildingId", g.name AS building,
        c.billed_unit_id AS "billedUnitId", ${cutoff.businessDate}::date - b.due_date AS days,
        COALESCE(pe.total,0) AS "penaltyOutstanding", rr.rent_charge_id IS NOT NULL AS "reversalRisk"
      FROM obligation_balances b JOIN rent c ON c.id=b.id JOIN leases l ON l.id=c.lease_id
      JOIN tenants t ON t.id=l.tenant_id
      ${verifiedAttributionJoin({ mode, recordedThrough: cutoff.recordedThrough })}
      LEFT JOIN units u ON u.id=${historical ? selectedUnit : Prisma.sql`coalesce(c.billed_unit_id,l.unit_id)`}
      LEFT JOIN properties p ON p.id=${selectedProperty} LEFT JOIN buildings g ON g.id=${selectedBuilding}
      LEFT JOIN penalty_by_rent pe ON pe.rent_charge_id=c.id LEFT JOIN reversal_risk rr ON rr.rent_charge_id=c.id
      WHERE b.kind='RENT' ${historical ? Prisma.sql`AND historical.property_id IS NOT NULL` : Prisma.empty}

    ),
    classified AS (
      SELECT a.*, CASE WHEN days <= 0 THEN 'NOT_YET_DUE' WHEN days <= 30 THEN 'DAYS_1_30'
        WHEN days <= 60 THEN 'DAYS_31_60' WHEN days <= 90 THEN 'DAYS_61_90' ELSE 'DAYS_91_PLUS' END AS bucket,
        ARRAY_REMOVE(ARRAY[
          CASE WHEN outstanding < 0 THEN 'NEGATIVE_OUTSTANDING' END,
          CASE WHEN adjusted < 0 THEN 'NEGATIVE_ADJUSTED' END,
          CASE WHEN applied < 0 THEN 'NEGATIVE_ALLOCATION' END,
          CASE WHEN applied > adjusted THEN 'OVER_ALLOCATED_OBLIGATION' END,
          CASE WHEN reference !~ '^RCH-[0-9]{4}-[0-9]+$' THEN 'UNEXPECTED_REFERENCE' END,
          CASE WHEN "unitId" IS NULL OR property IS NULL OR ("buildingId" IS NOT NULL AND building IS NULL)
            THEN 'INVALID_ATTRIBUTION' END,
          CASE WHEN "billedUnitId" IS NOT NULL AND "billedUnitId" <> "leaseUnitId" THEN 'BILLED_UNIT_MISMATCH' END,
          CASE WHEN EXISTS (SELECT 1 FROM rent_charges x JOIN leases lx ON lx.id=x.lease_id
            WHERE x.id<>a.id AND x.posted_at IS NOT NULL AND x.posted_at <= (${recorded}::timestamptz AT TIME ZONE 'UTC')
              AND x.recorded_at<=${recorded}::timestamptz AND x.effective_date<=${cutoff.businessDate}::date
              AND (coalesce(x.billed_unit_id,lx.unit_id)=a."unitId" OR x.lease_id=a.lease_id)
              AND x.period_start<=a.period_end AND x.period_end>=a.period_start)
            THEN 'OVERLAPPING_RENT' END,
          CASE WHEN "reversalRisk" THEN 'INCONSISTENT_REVERSAL' END
        ],NULL) AS issues
      FROM attributed a
    ),
    authorised_report AS (
      SELECT *, cardinality(issues)=0 AS valid FROM classified
    ),
    report AS (
      SELECT * FROM authorised_report WHERE true
        ${q.leaseId ? Prisma.sql`AND lease_id=${q.leaseId}` : Prisma.empty}
        ${q.propertyId ? Prisma.sql`AND "propertyId"=${q.propertyId}` : Prisma.empty}
        ${q.buildingId ? Prisma.sql`AND "buildingId"=${q.buildingId}` : Prisma.empty}
        ${q.unitId ? Prisma.sql`AND "unitId"=${q.unitId}` : Prisma.empty}
        ${q.bucket ? Prisma.sql`AND bucket=${q.bucket}` : Prisma.empty}
        ${
          search
            ? Prisma.sql`AND (reference ILIKE ${'%' + search + '%'}
          OR "leaseReference" ILIKE ${'%' + search + '%'} OR "tenantReference" ILIKE ${'%' + search + '%'}
          OR "tenantName" ILIKE ${'%' + search + '%'})`
            : Prisma.empty
        }
    )`;
}

const validOverdue = Prisma.sql`coalesce(sum(outstanding) FILTER (WHERE valid AND days>0),0)::text`;
const excludedOutstanding = Prisma.sql`coalesce(sum(outstanding) FILTER (WHERE NOT valid),0)::text`;

export function landlordRentAmounts(
  cutoff: Cutoff,
  chargeIds: string[],
  startDate: string,
) {
  return Prisma.sql`
    ${projection(
      {},
      { ...cutoff, attributionMode: 'VERIFIED_HISTORICAL' },
      {},
      Prisma.sql`AND c.id=ANY(${chargeIds}::text[])`,
      startDate,
    )}
    SELECT coalesce(sum(amount_minor),0)::text AS "RENT_BILLED",
      coalesce(sum(adjusted-amount_minor),0)::text AS "RENT_ADJUSTMENTS",
      coalesce(sum(applied),0)::text AS "RENT_ALLOCATED",
      coalesce(sum(outstanding),0)::text AS "RENT_OUTSTANDING",
      ${validOverdue} AS "RENT_OVERDUE"
    FROM report
  `;
}

export function arrearsDashboardTotals(
  cutoff: Cutoff,
  filters: Filters,
  attributionMode: AttributionMode = attributionDefault,
) {
  return Prisma.sql`
    ${projection({}, { ...cutoff, attributionMode }, filters)}
    SELECT jsonb_build_object(
      'validOverdueRent', ${validOverdue},
      'excludedRentOutstanding', ${excludedOutstanding},
      'excludedOverdueRent', coalesce(sum(outstanding) FILTER (WHERE NOT valid AND days>0),0)::text
    ) AS amounts
    FROM report
  `;
}

const totals = Prisma.sql`
  coalesce(sum(amount_minor),0)::text AS "originalRent",
  coalesce(sum(adjusted),0)::text AS "adjustedRent",
  coalesce(sum(applied),0)::text AS "allocatedRent",
  coalesce(sum(outstanding),0)::text AS "rawOutstanding",
  coalesce(sum(outstanding) FILTER (WHERE valid),0)::text AS "validOutstanding",
  ${validOverdue} AS "validOverdue",
  coalesce(sum(outstanding) FILTER (WHERE valid AND days<=0),0)::text AS "notYetDue",
  ${excludedOutstanding} AS "excludedOutstanding",
  coalesce(sum("penaltyOutstanding"),0)::text AS "penaltyOutstanding",
  count(*)::int AS "chargeCount", count(*) FILTER (WHERE NOT valid)::int AS "excludedCount",
  count(*) FILTER (WHERE valid AND days>0 AND outstanding>0)::int AS "overdueChargeCount",
  count(DISTINCT "tenantId") FILTER (WHERE valid AND days>0 AND outstanding>0)::int AS "tenantsInArrears",
  count(DISTINCT lease_id) FILTER (WHERE valid AND days>0 AND outstanding>0)::int AS "leasesInArrears",
  count(*) FILTER (WHERE "billedUnitId" IS NULL)::int AS "leaseUnitFallbackCount"`;
const amountFields = [
  'originalRent',
  'adjustedRent',
  'allocatedRent',
  'rawOutstanding',
  'validOutstanding',
  'validOverdue',
  'notYetDue',
  'excludedOutstanding',
  'penaltyOutstanding',
  'unallocated',
  'original',
  'adjusted',
  'allocated',
  'outstanding',
  'signedAmount',
];
function serialise(row: Record<string, unknown>) {
  return {
    ...row,
    ...Object.fromEntries(
      amountFields.flatMap((name) => {
        const value = row[name];
        return typeof value === 'string' ? [[name, moneyString(value)]] : [];
      }),
    ),
  };
}

export async function arrearsSummary(
  scope: FinancialScope,
  cutoff: ReportCutoff,
  q: Filters,
  includeFunds: boolean,
) {
  const [row] = await prisma.$queryRaw<
    Array<Record<string, unknown> & { ageing: Record<string, string> }>
  >`
    ${projection(scope, cutoff, q)}
    SELECT ${totals},
      coalesce((SELECT jsonb_object_agg(bucket, amount) FROM (
        SELECT bucket,sum(outstanding)::text AS amount FROM report WHERE valid AND outstanding>0 GROUP BY bucket
      ) a),'{}'::jsonb) ageing,
      ${includeFunds && cutoff.attributionMode !== 'VERIFIED_HISTORICAL' && fullPortfolio(scope, q) ? Prisma.sql`(SELECT coalesce(sum(unallocated),0)::text FROM payment_balances)` : Prisma.sql`NULL::text`} AS unallocated
    FROM report`;
  return {
    ...cutoff,
    currency: 'KES',
    attribution:
      cutoff.attributionMode === 'VERIFIED_HISTORICAL'
        ? 'VERIFIED_HISTORICAL'
        : 'CURRENT_PROPERTY_AND_BUILDING',
    ...serialise(row!),
    ageing: Object.fromEntries(
      buckets.map((bucket) => [
        bucket,
        moneyString(row!.ageing[bucket] ?? '0'),
      ]),
    ),
  };
}

const chargeRows = Prisma.sql`SELECT id, reference, lease_id AS "leaseId", "leaseReference", "tenantId", "tenantName",
  "tenantReference", "unitId", "unitReference", "propertyId", property, "buildingId", building,
  due_date::text AS "dueDate", greatest(days,0) AS "daysOverdue", bucket, valid, issues,
  "billedUnitId" IS NULL AS "leaseUnitFallback",
  amount_minor::text AS original, adjusted::text, (adjusted-amount_minor)::text AS adjustment,
  applied::text AS allocated, outstanding::text
  FROM report`;

function integrityRows(includeUnscoped: boolean, cutoff: ReportCutoff) {
  return Prisma.sql`
    SELECT id, reference, 'RENT_CHARGE' AS kind, issues, outstanding::text AS "signedAmount",
      "propertyId", lease_id AS "leaseId" FROM report WHERE NOT valid
    UNION ALL SELECT n.id, n.reference, 'PENALTY', ARRAY['INVALID_PENALTY_BALANCE'],
      n.outstanding::text, r."propertyId", r.lease_id FROM obligation_balances n
      JOIN penalty p ON p.id=n.id JOIN report r ON r.id=p.rent_charge_id
      WHERE n.kind='PENALTY' AND (n.outstanding<0 OR n.adjusted<0 OR n.applied<0)
    ${
      includeUnscoped
        ? Prisma.sql`
    UNION ALL SELECT p.id, p.reference, 'PAYMENT',
      ARRAY_REMOVE(ARRAY[
        CASE WHEN p.unallocated < 0 THEN 'PAYMENT_OVER_ALLOCATED' END,
        CASE WHEN p.net < 0 OR p.applied < 0 THEN 'NEGATIVE_PAYMENT_BALANCE' END,
        CASE WHEN (p.status='REVERSED' AND (p.net<>0 OR p.applied<>0)) THEN 'INCONSISTENT_REVERSAL' END,
        CASE WHEN p.reference !~ '^PAY-[0-9]{4}-[0-9]+$' THEN 'UNEXPECTED_REFERENCE' END
      ],NULL), p.unallocated::text, NULL, NULL
      FROM payment_balances p WHERE p.unallocated<0 OR p.net<0 OR p.applied<0
        OR (p.status='REVERSED' AND (p.net<>0 OR p.applied<>0)) OR p.reference !~ '^PAY-[0-9]{4}-[0-9]+$'
    UNION ALL SELECT a.id, a.reference, 'ALLOCATION',
      ARRAY[CASE WHEN c.posted_at IS NULL AND a.rent_charge_id IS NOT NULL THEN 'NON_POSTED_TARGET'
        WHEN r.id IS NOT NULL THEN 'INCONSISTENT_REVERSAL' ELSE 'UNRECOGNISED_PAYMENT' END],
      (a.allocated_amount_minor-coalesce(r.amount_minor,0))::text, NULL, c.lease_id
      FROM payment_allocations a LEFT JOIN rent_charges c ON c.id=a.rent_charge_id
        LEFT JOIN recognised p ON p.id=a.payment_id LEFT JOIN applicable_reversals r ON r.allocation_id=a.id
      WHERE a.recorded_at<=${cutoff.recordedThrough.toISOString()}::timestamptz AND a.effective_date<=${cutoff.businessDate}::date
        AND ((c.posted_at IS NULL AND a.rent_charge_id IS NOT NULL) OR p.id IS NULL OR
          (r.id IS NOT NULL AND r.amount_minor<>a.allocated_amount_minor))
    `
        : Prisma.empty
    }`;
}

const groupBy = {
  property: Prisma.sql`"propertyId", property`,
  building: Prisma.sql`"buildingId", building`,
  unit: Prisma.sql`"unitId", "unitReference"`,
  tenant: Prisma.sql`"tenantId", "tenantName"`,
  lease: Prisma.sql`lease_id, "leaseReference"`,
};
const groupKey = {
  property: Prisma.sql`"propertyId" AS "groupId", property AS label`,
  building: Prisma.sql`"buildingId" AS "groupId", building AS label`,
  unit: Prisma.sql`"unitId" AS "groupId", "unitReference" AS label`,
  tenant: Prisma.sql`"tenantId" AS "groupId", "tenantName" AS label`,
  lease: Prisma.sql`lease_id AS "groupId", "leaseReference" AS label`,
};

export async function arrearsRows(
  scope: FinancialScope,
  cutoff: ReportCutoff,
  q: Filters,
  page: Page,
  kind: 'charges' | 'integrity' | (typeof dimensions)[number],
) {
  const grouped = kind !== 'charges' && kind !== 'integrity';
  const order =
    kind === 'charges'
      ? page.sort === 'balance'
        ? Prisma.sql`outstanding::numeric DESC,id`
        : Prisma.sql`"dueDate",id`
      : kind === 'integrity'
        ? Prisma.sql`kind,id`
        : Prisma.sql`"validOverdue"::numeric DESC,"groupId" NULLS LAST`;
  const query = grouped
    ? Prisma.sql`SELECT ${groupKey[kind]}, ${totals} FROM report GROUP BY ${groupBy[kind]}`
    : kind === 'integrity'
      ? integrityRows(
          cutoff.attributionMode !== 'VERIFIED_HISTORICAL' &&
            fullPortfolio(scope, q),
          cutoff,
        )
      : chargeRows;
  const [result] = await prisma.$queryRaw<
    Array<{ rows: Array<Record<string, unknown>>; total: number }>
  >`
    ${projection(scope, cutoff, q)}, filtered AS (${query})
    SELECT (SELECT count(*)::int FROM filtered) total,
      coalesce((SELECT jsonb_agg(result) FROM (SELECT * FROM filtered ORDER BY ${order}
        LIMIT ${page.limit} OFFSET ${(page.page - 1) * page.limit}) result),'[]'::jsonb) rows`;
  return {
    ...cutoff,
    currency: 'KES',
    attribution:
      cutoff.attributionMode === 'VERIFIED_HISTORICAL'
        ? 'VERIFIED_HISTORICAL'
        : 'CURRENT_PROPERTY_AND_BUILDING',
    page: page.page,
    limit: page.limit,
    total: result?.total ?? 0,
    rows: (result?.rows ?? []).map((value) => {
      const row: Record<string, unknown> = {
        ...serialise(value),
        ...(kind === 'charges'
          ? {
              attribution:
                cutoff.attributionMode === 'VERIFIED_HISTORICAL'
                  ? 'VERIFIED_HISTORICAL'
                  : 'CURRENT_PROPERTY_AND_BUILDING',
            }
          : {}),
      };
      return typeof row['adjustment'] === 'string'
        ? { ...row, adjustment: moneyString(row['adjustment']) }
        : row;
    }),
  };
}

export async function arrearsWatchlist(
  scope: FinancialScope,
  cutoff: ReportCutoff,
  q: Filters,
  page: Page,
  standing?:
    | 'GOOD_STANDING'
    | 'CURRENTLY_OVERDUE'
    | 'PERSISTENT_ARREARS'
    | 'UNDER_REVIEW',
  repeated?: boolean,
  disputeStatus?: DisputeStatus,
) {
  const policy = await performancePolicy(cutoff);
  const [result] = await prisma.$queryRaw<
    Array<{ rows: Array<Record<string, unknown>>; total: number }>
  >`
    ${projection(scope, cutoff, q)}, ${performanceProjection(cutoff)}, performance_months AS (
      SELECT f."tenantId", date_trunc('month',f."periodStart"::date) AS month,
        bool_and(f."evidenceStatus"='VERIFIED' AND r.valid) AS complete,
        max(f."settlementDaysAfterDue") AS delay
      FROM results f JOIN authorised_report r ON r.id=f.id
      WHERE f.adjusted::numeric<>0
        AND f."periodStart"::date>=date_trunc('month',${cutoff.businessDate}::date)-make_interval(months => ${policy.windowMonths}::int)
        AND f."periodStart"::date<date_trunc('month',${cutoff.businessDate}::date)
      GROUP BY 1,2
    ), performance_totals AS (
      SELECT "tenantId",count(*) FILTER (WHERE complete AND delay>0)::int AS "lateMonths",
        count(*) FILTER (WHERE complete)::int AS "settledMonths" FROM performance_months GROUP BY "tenantId"
    ), dispute_totals AS (
      SELECT "tenantId", ${disputeSummary} AS "disputeStatus" FROM results GROUP BY "tenantId"
    ), grouped AS (
      SELECT "tenantId", "tenantName", "tenantReference", ${totals}, (array_agg(DISTINCT property ORDER BY property) FILTER (WHERE property IS NOT NULL))[1:10] AS properties, (array_agg(DISTINCT "unitReference" ORDER BY "unitReference") FILTER (WHERE "unitReference" IS NOT NULL))[1:10] AS units, (array_agg(DISTINCT "leaseReference" ORDER BY "leaseReference"))[1:10] AS leases,
        greatest(coalesce(max(days) FILTER (WHERE valid AND outstanding>0),0),0)::int AS "maximumOverdueDays",
        count(*) FILTER (WHERE valid AND days>30 AND outstanding>0)>0 AS persistent,
        count(*) FILTER (WHERE valid AND days>0 AND outstanding>0)>0 AS overdue
      FROM report GROUP BY "tenantId","tenantName","tenantReference"
    ), selected AS (
      SELECT grouped.*, coalesce(d."disputeStatus",'NONE') AS "disputeStatus", coalesce(p."lateMonths",0) AS "lateMonths", coalesce(p."settledMonths",0) AS "settledMonths", coalesce(p."lateMonths",0)>=${policy.lateThreshold} AS "repeatedLateSettlement", CASE WHEN persistent THEN 'PERSISTENT_ARREARS' WHEN overdue THEN 'CURRENTLY_OVERDUE'
        WHEN "excludedCount">0 THEN 'UNDER_REVIEW' ELSE 'GOOD_STANDING' END AS standing
      FROM grouped LEFT JOIN performance_totals p USING ("tenantId")
      LEFT JOIN dispute_totals d USING ("tenantId")
    ), filtered AS (
      SELECT * FROM selected WHERE true ${disputeStatus ? Prisma.sql`AND "disputeStatus"=${disputeStatus}` : Prisma.empty} ${standing ? Prisma.sql`AND standing=${standing}` : Prisma.empty} ${repeated === undefined ? Prisma.empty : Prisma.sql`AND "repeatedLateSettlement"=${repeated}`}
    )
    SELECT (SELECT count(*)::int FROM filtered) AS total,
      coalesce((SELECT jsonb_agg(row) FROM (SELECT * FROM filtered ORDER BY "validOverdue"::numeric DESC,"tenantId"
        LIMIT ${page.limit} OFFSET ${(page.page - 1) * page.limit}) row),'[]'::jsonb) AS rows`;
  return {
    ...cutoff,
    currency: 'KES',
    policyVersion: policy.id,
    page: page.page,
    limit: page.limit,
    total: result?.total ?? 0,
    rows: (result?.rows ?? []).map(serialise),
  };
}
