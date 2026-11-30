import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { financialProjection, type Cutoff } from './finance-read';
import { moneyString } from './money';
import {
  attributionDefault,
  verifiedAttributionJoin,
  type Attribution,
  type AttributionMode,
} from './historical-attribution';
import { arrearsDashboardTotals } from './arrears-read';

export type Window = {
  opening: Cutoff;
  attributionMode?: AttributionMode | undefined;
  closing: Cutoff;
  mode: 'AS_KNOWN_AT_TIME' | 'RESTATED_AS_OF_RECORDED_THROUGH';
};
export type ReportScope = {
  propertyId?: string;
  buildingId?: string;
  unitId?: string;
};

function movements(
  cutoff: Cutoff,
  scope: ReportScope,
  attribution: Attribution,
) {
  const historical = attribution.mode === 'VERIFIED_HISTORICAL';
  const historicalScope = Prisma.sql`AND EXISTS (
    SELECT 1 FROM (VALUES (1)) seed(value)
    ${verifiedAttributionJoin(attribution)}
    WHERE historical.property_id IS NOT NULL
    ${scope.propertyId ? Prisma.sql`AND historical.property_id=${scope.propertyId}` : Prisma.empty}
    ${scope.buildingId ? Prisma.sql`AND historical.building_id=${scope.buildingId}` : Prisma.empty}
    ${scope.unitId ? Prisma.sql`AND historical.unit_id=${scope.unitId}` : Prisma.empty}
  )`;
  const rentFilter =
    scope.propertyId || scope.buildingId || scope.unitId
      ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM leases lease_scope JOIN units unit_scope
        ON unit_scope.id = coalesce(c.billed_unit_id, lease_scope.unit_id)
      WHERE lease_scope.id = c.lease_id
        ${scope.propertyId ? Prisma.sql`AND unit_scope.property_id = ${scope.propertyId}` : Prisma.empty}
        ${
          scope.buildingId
            ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM buildings building_scope WHERE building_scope.id = unit_scope.building_id
            AND building_scope.property_id = unit_scope.property_id AND building_scope.id = ${scope.buildingId}
        )`
            : Prisma.empty
        }
        ${scope.unitId ? Prisma.sql`AND unit_scope.id = ${scope.unitId}` : Prisma.empty}
    )`
      : Prisma.empty;
  return Prisma.sql`
    ${financialProjection({}, cutoff, historical ? historicalScope : rentFilter)},
    attributed AS (
      SELECT o.*, ${
        historical
          ? Prisma.sql`historical.property_id, historical.unit_id, historical.building_id`
          : Prisma.sql`p.id AS property_id, u.id AS unit_id, g.id AS building_id`
      },
        array_remove(ARRAY[
          CASE WHEN c.billed_unit_id IS NULL THEN 'LEASE_UNIT_FALLBACK' END,
          CASE WHEN c.billed_unit_id <> l.unit_id THEN 'BILLED_UNIT_MISMATCH' END,
          ${historical ? Prisma.sql`historical.status` : Prisma.sql`CASE WHEN p.id IS NOT NULL THEN 'CURRENT_PROPERTY_ASSOCIATION' END`},
          CASE WHEN ${!historical} AND (p.id IS NULL OR (u.building_id IS NOT NULL AND g.id IS NULL))
            THEN 'INCONSISTENT_ATTRIBUTION' END,
          CASE WHEN o.outstanding < 0 OR o.applied < 0 OR o.adjusted < 0
            THEN 'FINANCIAL_INTEGRITY_EXCEPTION' END
        ], NULL) AS warnings
      FROM obligation_balances o
      JOIN leases l ON l.id = o.lease_id
      LEFT JOIN penalty_entries n ON o.kind = 'PENALTY' AND n.id = o.id
      JOIN rent c ON c.id = CASE WHEN o.kind = 'RENT' THEN o.id ELSE n.rent_charge_id END
      ${verifiedAttributionJoin(attribution)}
      LEFT JOIN units u ON u.id = coalesce(c.billed_unit_id, l.unit_id)
      LEFT JOIN properties p ON p.id = u.property_id
      LEFT JOIN buildings g ON g.id = u.building_id AND g.property_id = p.id
    ),
    movements AS (
      SELECT id, reference, id AS target, kind, 'CHARGE' AS type, effective_date, recorded_at,
        amount_minor::numeric AS impact FROM attributed
      UNION ALL
      SELECT j.id, j.reference, o.id, o.kind, j.direction::text, j.effective_date, j.recorded_at,
        CASE WHEN j.direction = 'DEBIT' THEN j.amount_minor ELSE -j.amount_minor END
      FROM adjustments j JOIN attributed o ON o.id = coalesce(j.rent_charge_id, j.penalty_entry_id)
        AND o.kind = CASE WHEN j.rent_charge_id IS NULL THEN 'PENALTY' ELSE 'RENT' END
      UNION ALL
      SELECT a.id, a.reference, o.id, o.kind, 'ALLOCATION', a.effective_date, a.recorded_at,
        -a.allocated_amount_minor::numeric
      FROM allocations a JOIN attributed o ON o.id = coalesce(a.rent_charge_id, a.penalty_entry_id)
        AND o.kind = CASE WHEN a.rent_charge_id IS NULL THEN 'PENALTY' ELSE 'RENT' END
      UNION ALL
      SELECT r.id, r.reference, o.id, o.kind, 'ALLOCATION_REVERSAL', r.effective_date, r.recorded_at,
        r.amount_minor::numeric
      FROM applicable_reversals r JOIN allocations a ON a.id = r.allocation_id
      JOIN attributed o ON o.id = coalesce(a.rent_charge_id, a.penalty_entry_id)
        AND o.kind = CASE WHEN a.rent_charge_id IS NULL THEN 'PENALTY' ELSE 'RENT' END
    )`;
}

type Amounts = Record<string, string>;
type Line = {
  id: string;
  reference: string;
  kind: string;
  type: string;
  effectiveDate: string;
  recordedAt: string;
  impact: string;
  lateRecorded: boolean;
  leaseId: string;
  unitId: string | null;
  buildingId: string | null;
  warnings: string[];
};
function formatAmounts(record: Amounts): Amounts {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, moneyString(value)]),
  );
}

export async function propertyStatement(
  scope: ReportScope & { propertyId: string },
  window: Window,
  page: number,
  limit: number,
) {
  const attribution = {
    mode: window.attributionMode ?? attributionDefault,
    recordedThrough: window.closing.recordedThrough,
  };
  const [row] = await prisma.$queryRaw<
    Array<{
      property: { id: string; reference: string; name: string };
      totals: Array<Amounts & { kind: string }>;
      rows: Line[];
      total: number;
      warnings: Array<{
        code: string;
        count: number;
        signedOutstanding: string;
      }>;
    }>
  >(Prisma.sql`
    ${movements(window.closing, scope, attribution)},
    opening_events AS (
      ${movements(window.opening, scope, attribution)}
      SELECT id, type, kind, impact FROM movements
    ),
    period_events AS (
      SELECT m.*, m.effective_date <= ${window.opening.businessDate}::date AS late
      FROM movements m WHERE NOT EXISTS (
        SELECT 1 FROM opening_events e WHERE e.id = m.id AND e.type = m.type AND e.kind = m.kind
      )
    ),
    totals AS (
      SELECT k.kind,
        coalesce((SELECT sum(impact) FROM opening_events o WHERE o.kind=k.kind),0)::text AS opening,
        coalesce(sum(impact) FILTER (WHERE type='CHARGE'),0)::text AS charges,
        coalesce(sum(impact) FILTER (WHERE type='DEBIT'),0)::text AS debits,
        coalesce(sum(impact) FILTER (WHERE type='CREDIT'),0)::text AS credits,
        coalesce(sum(impact) FILTER (WHERE type IN ('DEBIT','CREDIT')),0)::text AS "netAdjustments",
        coalesce(-sum(impact) FILTER (WHERE type='ALLOCATION'),0)::text AS "grossAllocations",
        coalesce(sum(impact) FILTER (WHERE type='ALLOCATION_REVERSAL'),0)::text AS "allocationReversals",
        coalesce(-sum(impact) FILTER (WHERE type IN ('ALLOCATION','ALLOCATION_REVERSAL')),0)::text AS "netAllocations",
        coalesce(sum(impact) FILTER (WHERE late),0)::text AS "lateRecordedImpact",
        coalesce((SELECT sum(outstanding) FROM attributed a WHERE a.kind=k.kind),0)::text AS closing
      FROM (VALUES ('RENT'),('PENALTY')) k(kind)
      LEFT JOIN period_events e ON e.kind=k.kind GROUP BY k.kind
    ),
    line_page AS (
      SELECT m.id, m.reference, m.kind, m.type, m.effective_date::text AS "effectiveDate",
        m.recorded_at AS "recordedAt", m.impact::text AS impact, m.late AS "lateRecorded",
        a.lease_id AS "leaseId", a.unit_id AS "unitId", a.building_id AS "buildingId", a.warnings
      FROM period_events m JOIN attributed a ON a.id=m.target AND a.kind=m.kind
      ORDER BY m.effective_date, m.recorded_at, m.type, m.id
      LIMIT ${limit} OFFSET ${(page - 1) * limit}
    ),
    warning_totals AS (
      SELECT code, count(*)::int AS count, sum(outstanding)::text AS "signedOutstanding"
      FROM attributed CROSS JOIN LATERAL unnest(warnings) code GROUP BY code
    )
    SELECT jsonb_build_object('id',p.id,'reference',p.reference,'name',p.name) AS property,
      (SELECT jsonb_agg(totals ORDER BY kind) FROM totals) AS totals,
      (SELECT count(*)::int FROM period_events) AS total,
      coalesce((SELECT jsonb_agg(line_page ORDER BY "effectiveDate","recordedAt",type,id) FROM line_page),'[]') AS rows,
      coalesce((SELECT jsonb_agg(warning_totals ORDER BY code) FROM warning_totals),'[]') AS warnings
    FROM properties p WHERE p.id=${scope.propertyId}
  `);
  if (!row) return null;
  return {
    ...row,
    currency: 'KES',
    ...window,
    attribution,
    scope,
    generatedAt: new Date(),
    totals: row.totals.map<Amounts & { kind: string }>(
      ({ kind, ...amounts }) => ({
        kind,
        ...formatAmounts(amounts),
      }),
    ),
    warnings: row.warnings.map((warning) => ({
      ...warning,
      signedOutstanding: moneyString(warning.signedOutstanding),
    })),
    rows: row.rows.map((line) => ({
      ...line,
      impact: moneyString(line.impact),
    })),
    page,
    limit,
  };
}

export async function financialDashboard(
  cutoff: Cutoff,
  scope: ReportScope,
  attributionMode: AttributionMode = attributionDefault,
) {
  const attribution = {
    mode: attributionMode,
    recordedThrough: cutoff.recordedThrough,
  };
  const organisation =
    !scope.propertyId &&
    !scope.buildingId &&
    !scope.unitId &&
    attributionMode === attributionDefault;
  const [row] = await prisma.$queryRaw<
    Array<{ amounts: Amounts; integrityCount: number }>
  >(Prisma.sql`
    ${movements(cutoff, scope, attribution)},
    arrears_totals AS (${arrearsDashboardTotals(cutoff, scope, attributionMode)})
    SELECT jsonb_build_object(
      'postedRent', coalesce(sum(amount_minor) FILTER (WHERE kind='RENT'),0)::text,
      'netRentAdjustments', coalesce(sum(adjusted-amount_minor) FILTER (WHERE kind='RENT'),0)::text,
      'adjustedRent', coalesce(sum(adjusted) FILTER (WHERE kind='RENT'),0)::text,
      'netRentAllocations', coalesce(sum(applied) FILTER (WHERE kind='RENT'),0)::text,
      'netPenaltyAllocations', coalesce(sum(applied) FILTER (WHERE kind='PENALTY'),0)::text,
      'outstandingRent', coalesce(sum(outstanding) FILTER (WHERE kind='RENT'),0)::text,
      'overdueRent', coalesce(sum(outstanding) FILTER (WHERE kind='RENT' AND due_date<${cutoff.businessDate}::date),0)::text,
      'postedPenalties', coalesce(sum(amount_minor) FILTER (WHERE kind='PENALTY'),0)::text,
      'outstandingPenalties', coalesce(sum(outstanding) FILTER (WHERE kind='PENALTY'),0)::text,
      'allocationReversals', (SELECT coalesce(sum(impact),0)::text FROM movements WHERE type='ALLOCATION_REVERSAL'),
      'grossDebits', (SELECT coalesce(sum(impact),0)::text FROM movements WHERE type='DEBIT'),
      'grossCredits', (SELECT coalesce(-sum(impact),0)::text FROM movements WHERE type='CREDIT'),
      'excludedSignedOutstanding', coalesce(sum(outstanding) FILTER (
        WHERE 'FINANCIAL_INTEGRITY_EXCEPTION'=ANY(warnings) OR 'INCONSISTENT_ATTRIBUTION'=ANY(warnings)),0)::text
    ) || (SELECT amounts FROM arrears_totals) ${
      organisation
        ? Prisma.sql`|| (SELECT jsonb_build_object(
      'grossConfirmedReceipts', coalesce(sum(amount_minor),0)::text,
      'paymentReversals', coalesce(sum(amount_minor-net),0)::text,
      'netConfirmedReceipts', coalesce(sum(net),0)::text,
      'unallocatedFunds', coalesce(sum(unallocated),0)::text,
      'exceptionUnallocatedFunds', coalesce(sum(unallocated) FILTER (WHERE net<0 OR applied<0 OR unallocated<0),0)::text,
      'recognisedReplacementReceipts', coalesce(sum(net) FILTER (WHERE EXISTS (
        SELECT 1 FROM payments replacement WHERE replacement.id=payment_balances.id AND replacement.replaces_payment_id IS NOT NULL
      )),0)::text
    ) FROM payment_balances)`
        : Prisma.empty
    } AS amounts,
    (count(*) FILTER (
      WHERE 'FINANCIAL_INTEGRITY_EXCEPTION'=ANY(warnings) OR 'INCONSISTENT_ATTRIBUTION'=ANY(warnings)
    ) ${organisation ? Prisma.sql`+ (SELECT count(*) FROM payment_balances WHERE net<0 OR applied<0 OR unallocated<0)` : Prisma.empty})::int AS "integrityCount"
    FROM attributed
  `);
  return {
    ...cutoff,
    attribution,
    scope,
    currency: 'KES',
    amounts: formatAmounts(row!.amounts),
    integrityCount: row!.integrityCount,
  };
}
