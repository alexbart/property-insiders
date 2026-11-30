import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { financialProjection, type FinancialScope } from './finance-read';
import type { ReportCutoff } from './arrears-read';
import { moneyString } from './money';

export const disputeStatuses = ['NONE', 'UNDER_REVIEW', 'RESOLVED'] as const;
export type DisputeStatus = (typeof disputeStatuses)[number];

export const disputeSummary = Prisma.sql`
  CASE WHEN bool_or("disputeStatus"='UNDER_REVIEW') THEN 'UNDER_REVIEW'
    WHEN bool_or("disputeStatus"='RESOLVED') THEN 'RESOLVED' ELSE 'NONE' END`;

export async function paymentPerformance(
  scope: FinancialScope,
  cutoff: ReportCutoff,
  page: number,
  limit: number,
) {
  const policy = await performancePolicy(cutoff);
  const [result] = await prisma.$queryRaw<
    Array<{
      total: number;
      lateMonths: number;
      settledMonths: number;
      longestDelay: number;
      disputeStatus: DisputeStatus;
      rows: Array<Record<string, unknown>>;
    }>
  >`
    ${financialProjection(scope, cutoff)},
    ${performanceProjection(cutoff)}
    , monthly AS (
      SELECT date_trunc('month',"periodStart"::date) AS month,
        bool_and("evidenceStatus"='VERIFIED') AS complete,
        max("settlementDaysAfterDue") AS delay
      FROM results
      WHERE adjusted::numeric<>0
        AND "periodStart"::date>=date_trunc('month',${cutoff.businessDate}::date)-make_interval(months => ${policy.windowMonths}::int)
        AND "periodStart"::date<date_trunc('month',${cutoff.businessDate}::date)
      GROUP BY 1
    )
    SELECT (SELECT count(*)::int FROM results) AS total,
      (SELECT ${disputeSummary} FROM results) AS "disputeStatus",
      (SELECT count(*) FILTER (WHERE complete AND delay>0)::int FROM monthly) AS "lateMonths",
      (SELECT count(*) FILTER (WHERE complete)::int FROM monthly) AS "settledMonths",
      (SELECT coalesce(max(delay) FILTER (WHERE complete),0)::int FROM monthly) AS "longestDelay",
      coalesce((SELECT jsonb_agg(row) FROM (
        SELECT * FROM results ORDER BY "periodStart" DESC,id LIMIT ${limit} OFFSET ${(page - 1) * limit}
      ) row),'[]'::jsonb) AS rows`;
  return {
    ...cutoff,
    currency: 'KES',
    policyVersion: policy.id,
    completedMonthsWindow: policy.windowMonths,
    lateThreshold: policy.lateThreshold,
    lateMonths: result?.lateMonths ?? 0,
    settledMonths: result?.settledMonths ?? 0,
    longestDelay: result?.longestDelay ?? 0,
    disputeStatus: result?.disputeStatus ?? 'NONE',
    repeatedLateSettlement: (result?.lateMonths ?? 0) >= policy.lateThreshold,
    page,
    limit,
    total: result?.total ?? 0,
    rows: (result?.rows ?? []).map((row) => ({
      ...row,
      ...Object.fromEntries(
        ['original', 'adjusted', 'allocated', 'outstanding'].map((key) => [
          key,
          moneyString(String(row[key])),
        ]),
      ),
    })),
  };
}

export function performanceProjection(cutoff: ReportCutoff) {
  return Prisma.sql`
    events AS (
      SELECT id AS charge_id, effective_date AS day, amount_minor::numeric AS delta FROM rent
      UNION ALL SELECT rent_charge_id, effective_date,
        CASE WHEN direction='DEBIT' THEN amount_minor::numeric ELSE -amount_minor::numeric END
        FROM adjustments WHERE rent_charge_id IS NOT NULL
      UNION ALL SELECT rent_charge_id, effective_date, -allocated_amount_minor::numeric
        FROM allocations WHERE rent_charge_id IS NOT NULL
      UNION ALL SELECT a.rent_charge_id, r.effective_date, r.amount_minor::numeric
        FROM applicable_reversals r JOIN allocations a ON a.id=r.allocation_id WHERE a.rent_charge_id IS NOT NULL
    ),
    daily AS (
      SELECT charge_id, day, sum(delta) AS delta FROM events GROUP BY charge_id,day
    ),
    balances AS (
      SELECT charge_id, day, sum(delta) OVER (PARTITION BY charge_id ORDER BY day) AS balance FROM daily
    ),
    last_open AS (
      SELECT charge_id,max(day) FILTER (WHERE balance>0) AS day FROM balances GROUP BY charge_id
    ),
    settlement AS (
      SELECT b.charge_id,min(b.day) AS day
      FROM balances b JOIN last_open o ON o.charge_id=b.charge_id
      WHERE b.balance=0 AND (o.day IS NULL OR b.day>o.day)
      GROUP BY b.charge_id
    ),
    evidence AS (
      SELECT a.rent_charge_id AS charge_id,
        count(*)::int AS count, min(p.transaction_at) AS "earliestExternalTransactionAt",
        max(p.confirmed_at) AS "latestReceiptRecognitionAt", max(a.recorded_at) AS "latestAllocationRecordedAt",
        count(r.id)::int AS "allocationReversalCount"
      FROM allocations a JOIN recognised p ON p.id=a.payment_id
      LEFT JOIN applicable_reversals r ON r.allocation_id=a.id
      WHERE a.rent_charge_id IS NOT NULL GROUP BY a.rent_charge_id
    ),
    results AS (
      SELECT c.id,c.reference,c.lease_id AS "leaseId",l.tenant_id AS "tenantId",c.period_start::text AS "periodStart",c.period_end::text AS "periodEnd",
        c.due_date::text AS "dueDate", c.amount_minor::text AS original,b.adjusted::text AS adjusted,
        b.applied::text AS allocated,b.outstanding::text AS outstanding,
        CASE WHEN b.outstanding=0 AND b.adjusted>0 AND b.applied>0 THEN s.day::text END AS "fullySettledOn",
        CASE WHEN b.outstanding=0 AND b.adjusted>0 AND b.applied>0 THEN greatest(s.day-c.due_date,0) END AS "settlementDaysAfterDue",
        coalesce(review.status::text,'NONE') AS "disputeStatus",
        CASE WHEN review.status='UNDER_REVIEW' OR b.outstanding<0 OR b.adjusted<0 OR b.applied<0 THEN 'UNDER_REVIEW'
          WHEN b.outstanding=0 AND b.adjusted>0 AND b.applied>0 AND s.day IS NOT NULL THEN 'VERIFIED' ELSE 'PROVISIONAL' END AS "evidenceStatus",
        coalesce(e.count,0) AS "allocationCount",e."earliestExternalTransactionAt",
        e."latestReceiptRecognitionAt",e."latestAllocationRecordedAt",
        coalesce(e."allocationReversalCount",0) AS "allocationReversalCount", (coalesce(e."allocationReversalCount",0)>0 OR EXISTS (SELECT 1 FROM adjustments a WHERE a.rent_charge_id=c.id)) AS "correctionVisible"
      FROM rent c JOIN leases l ON l.id=c.lease_id JOIN obligation_balances b ON b.id=c.id AND b.kind='RENT'
      LEFT JOIN settlement s ON s.charge_id=c.id LEFT JOIN evidence e ON e.charge_id=c.id
      LEFT JOIN LATERAL (
        SELECT status FROM payment_performance_reviews v WHERE v.rent_charge_id=c.id
          AND v.effective_date<=${cutoff.businessDate}::date AND v.recorded_at<=${cutoff.recordedThrough.toISOString()}::timestamptz
        ORDER BY v.effective_date DESC,v.recorded_at DESC,v.id DESC LIMIT 1
      ) review ON true
    )`;
}

export async function performancePolicy(cutoff: ReportCutoff) {
  const policy = await prisma.paymentPerformancePolicy.findFirst({
    where: {
      effectiveDate: { lte: new Date(cutoff.businessDate) },
      recordedAt: { lte: cutoff.recordedThrough },
    },
    orderBy: [
      { effectiveDate: 'desc' },
      { recordedAt: 'desc' },
      { id: 'desc' },
    ],
    select: { id: true, windowMonths: true, lateThreshold: true },
  });
  return (
    policy ?? {
      id: 'ledger-settlement-3-of-6-v1',
      windowMonths: 6,
      lateThreshold: 3,
    }
  );
}
