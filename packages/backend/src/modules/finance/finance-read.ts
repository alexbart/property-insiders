import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { moneyString } from './money';

export type FinancialScope = {
  tenantUserId?: string;
  tenantId?: string;
  leaseId?: string;
};
export type Cutoff = { businessDate: string; recordedThrough: Date };
export type Page = {
  page: number;
  limit: number;
  search?: string | undefined;
  kind?: string | undefined;
  obligationId?: string | undefined;
};
export const organisationWide = (scope: FinancialScope) =>
  !scope.tenantUserId && !scope.tenantId && !scope.leaseId;

export function financialProjection(
  scope: FinancialScope,
  cutoff: Cutoff,
  rentFilter = Prisma.empty,
  activityStart?: string,
) {
  const { businessDate, recordedThrough } = cutoff;
  const recorded = recordedThrough.toISOString();
  return Prisma.sql`
    WITH authorised AS (
      SELECT l.id FROM leases l JOIN tenants t ON t.id = l.tenant_id WHERE true
      ${scope.tenantUserId ? Prisma.sql`AND t.user_id = ${scope.tenantUserId}` : Prisma.empty}
      ${scope.tenantId ? Prisma.sql`AND t.id = ${scope.tenantId}` : Prisma.empty}
      ${scope.leaseId ? Prisma.sql`AND l.id = ${scope.leaseId}` : Prisma.empty}
    ),
    recognised AS (
      SELECT p.id, p.reference, p.method, p.transaction_at, p.confirmed_at, p.effective_date, p.amount_minor
      FROM payments p WHERE p.confirmed_at <= ${recorded}::timestamptz AND p.effective_date <= ${businessDate}::date
    ),
    rent AS (
      SELECT c.* FROM rent_charges c JOIN authorised l ON l.id = c.lease_id
      WHERE c.posted_at IS NOT NULL AND c.posted_at <= (${recorded}::timestamptz AT TIME ZONE 'UTC')
        AND c.recorded_at <= ${recorded}::timestamptz AND c.effective_date <= ${businessDate}::date
        ${rentFilter}
    ),
    penalty AS (
      SELECT p.*, c.lease_id FROM penalty_entries p JOIN rent c ON c.id = p.rent_charge_id
      WHERE p.recorded_at <= ${recorded}::timestamptz AND p.effective_date <= ${businessDate}::date
    ),
    applicable_reversals AS (
      SELECT * FROM financial_reversals
      WHERE recorded_at <= ${recorded}::timestamptz AND effective_date <= ${businessDate}::date
    ),
    adjustments AS (
      SELECT j.*, coalesce(c.lease_id, n.lease_id) AS lease_id
      FROM financial_adjustments j LEFT JOIN rent c ON j.rent_charge_id = c.id
      LEFT JOIN penalty n ON j.penalty_entry_id = n.id
      WHERE (c.id IS NOT NULL OR n.id IS NOT NULL)
        AND j.recorded_at <= ${recorded}::timestamptz AND j.effective_date <= ${businessDate}::date
        ${activityStart ? Prisma.sql`AND j.effective_date >= ${activityStart}::date` : Prisma.empty}
    ),
    allocations AS (
      SELECT a.*, coalesce(c.lease_id, n.lease_id) AS lease_id
      FROM payment_allocations a JOIN recognised p ON p.id = a.payment_id
      LEFT JOIN rent c ON a.rent_charge_id = c.id LEFT JOIN penalty n ON a.penalty_entry_id = n.id
      WHERE (c.id IS NOT NULL OR n.id IS NOT NULL)
        AND a.recorded_at <= ${recorded}::timestamptz AND a.effective_date <= ${businessDate}::date
        ${activityStart ? Prisma.sql`AND a.effective_date >= ${activityStart}::date` : Prisma.empty}
    ),
    net_allocations AS (
      SELECT a.*, (a.allocated_amount_minor::numeric - coalesce(r.amount_minor, 0)) AS net
      FROM allocations a LEFT JOIN applicable_reversals r ON r.allocation_id = a.id
        ${activityStart ? Prisma.sql`AND r.effective_date >= ${activityStart}::date` : Prisma.empty}
    ),
    income AS (
      SELECT p.*, (p.amount_minor::numeric - coalesce(r.amount_minor, 0)) AS net,
        CASE WHEN r.id IS NOT NULL THEN 'REVERSED' ELSE 'CONFIRMED' END AS status
      FROM recognised p LEFT JOIN applicable_reversals r ON r.payment_id = p.id
    ),
    obligations AS (
      SELECT id, reference, lease_id, 'RENT' AS kind, due_date, effective_date, recorded_at, amount_minor, period_start, period_end FROM rent
      UNION ALL SELECT id, reference, lease_id, 'PENALTY', accrual_date, effective_date, recorded_at, amount_minor, NULL::date, NULL::date FROM penalty
    ),
    adjustment_totals AS (
      SELECT coalesce(rent_charge_id, penalty_entry_id) AS target,
        CASE WHEN rent_charge_id IS NULL THEN 'PENALTY' ELSE 'RENT' END AS kind,
        sum(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE -amount_minor END) AS delta
      FROM adjustments GROUP BY 1, 2
    ),
    allocation_totals AS (
      SELECT coalesce(rent_charge_id, penalty_entry_id) AS target,
        CASE WHEN rent_charge_id IS NULL THEN 'PENALTY' ELSE 'RENT' END AS kind,
        sum(net) AS assigned
      FROM net_allocations GROUP BY 1, 2
    ),
    obligation_balances AS (
      SELECT o.*, o.amount_minor::numeric + coalesce(j.delta, 0) AS adjusted,
        coalesce(a.assigned, 0) AS applied,
        o.amount_minor::numeric + coalesce(j.delta, 0) - coalesce(a.assigned, 0) AS outstanding
      FROM obligations o LEFT JOIN adjustment_totals j ON j.target = o.id AND j.kind = o.kind
      LEFT JOIN allocation_totals a ON a.target = o.id AND a.kind = o.kind
    ),
    payment_balances AS (
      SELECT p.*, coalesce(a.applied, 0) AS applied, p.net - coalesce(a.applied, 0) AS unallocated
      FROM income p LEFT JOIN (SELECT payment_id, sum(net) AS applied FROM net_allocations GROUP BY payment_id) a ON a.payment_id = p.id
    )`;
}

export async function financeSummary(scope: FinancialScope, cutoff: Cutoff) {
  type Totals = {
    postedRent: string;
    adjustedRent: string;
    rentOutstanding: string;
    overdueRent: string;
    postedPenalties: string;
    adjustedPenalties: string;
    penaltyOutstanding: string;
    totalOutstanding: string;
    allocations: string;
    negativeObligations: number;
    netPayments: string | null;
    unallocated: string | null;
    negativePayments: number | null;
  };
  const [row] = await prisma.$queryRaw<Totals[]>(Prisma.sql`
    ${financialProjection(scope, cutoff)}
    SELECT
      coalesce(sum(amount_minor) FILTER (WHERE kind = 'RENT'), 0)::text AS "postedRent",
      coalesce(sum(adjusted) FILTER (WHERE kind = 'RENT'), 0)::text AS "adjustedRent",
      coalesce(sum(outstanding) FILTER (WHERE kind = 'RENT'), 0)::text AS "rentOutstanding",
      coalesce(sum(outstanding) FILTER (WHERE kind = 'RENT' AND due_date < ${cutoff.businessDate}::date), 0)::text AS "overdueRent",
      coalesce(sum(amount_minor) FILTER (WHERE kind = 'PENALTY'), 0)::text AS "postedPenalties",
      coalesce(sum(adjusted) FILTER (WHERE kind = 'PENALTY'), 0)::text AS "adjustedPenalties",
      coalesce(sum(outstanding) FILTER (WHERE kind = 'PENALTY'), 0)::text AS "penaltyOutstanding",
      coalesce(sum(outstanding), 0)::text AS "totalOutstanding",
      coalesce(sum(applied), 0)::text AS allocations,
      count(*) FILTER (WHERE outstanding < 0 OR applied < 0)::int AS "negativeObligations",
      ${
        organisationWide(scope)
          ? Prisma.sql`
        (SELECT coalesce(sum(net), 0)::text FROM payment_balances) AS "netPayments",
        (SELECT coalesce(sum(unallocated), 0)::text FROM payment_balances) AS unallocated,
        (SELECT count(*)::int FROM payment_balances WHERE net < 0 OR applied < 0 OR unallocated < 0) AS "negativePayments"
      `
          : Prisma.sql`NULL::text AS "netPayments", NULL::text AS unallocated, NULL::int AS "negativePayments"`
      }
    FROM obligation_balances`);
  const { negativeObligations, negativePayments, ...totals } = row!;
  return {
    currency: 'KES',
    ...cutoff,
    balances: Object.fromEntries(
      Object.entries(totals).map(([key, value]) => [
        key,
        value === null ? null : moneyString(value),
      ]),
    ),
    integrity: { negativeObligations, negativePayments },
  };
}

type TransactionRow = {
  id: string;
  reference: string;
  leaseId: string | null;
  type: string;
  status: string;
  effectiveDate: string;
  recordedAt: string;
  amount: string;
  [key: string]: unknown;
};

function register(scope: FinancialScope, view: 'ledger' | 'rent' | 'payments') {
  if (view === 'rent')
    return Prisma.sql`
    SELECT id, reference, lease_id AS "leaseId", 'RENT_CHARGE' AS type, 'POSTED' AS status,
      effective_date::text AS "effectiveDate", recorded_at AS "recordedAt", amount_minor::text AS amount,
      due_date::text AS "dueDate", period_start::text AS "periodStart", period_end::text AS "periodEnd",
      adjusted::text AS adjusted, applied::text AS allocated, outstanding::text AS outstanding,
      CASE WHEN outstanding < 0 OR applied < 0 THEN 'INTEGRITY_ERROR'
        WHEN outstanding = 0 THEN 'SETTLED' WHEN applied > 0 THEN 'PARTIALLY_APPLIED' ELSE 'UNAPPLIED' END AS settlement
    FROM obligation_balances WHERE kind = 'RENT'`;
  if (view === 'payments')
    return organisationWide(scope)
      ? Prisma.sql`
    SELECT id, reference, NULL::text AS "leaseId", 'PAYMENT' AS type, status, effective_date::text AS "effectiveDate",
      confirmed_at AS "recordedAt", net::text AS amount, amount_minor::text AS "originalAmount",
      net::text AS "netRecognisedAmount", method::text, transaction_at AS "transactionAt",
      applied::text AS allocated, unallocated::text AS unallocated FROM payment_balances`
      : Prisma.sql`
    SELECT p.id, p.reference, NULL::text AS "leaseId", 'PAYMENT' AS type, p.status, p.effective_date::text AS "effectiveDate",
      p.confirmed_at AS "recordedAt", sum(a.net)::text AS amount, p.method::text, sum(a.net)::text AS allocated
    FROM net_allocations a JOIN income p ON p.id = a.payment_id
    GROUP BY p.id, p.reference, p.status, p.effective_date, p.confirmed_at, p.method
    HAVING sum(a.net) > 0`;
  return Prisma.sql`
    SELECT id, reference, lease_id AS "leaseId", CASE WHEN kind = 'RENT' THEN 'RENT_CHARGE' ELSE 'PENALTY' END AS type,
      'POSTED' AS status, effective_date::text AS "effectiveDate", recorded_at AS "recordedAt", amount_minor::text AS amount,
      'DEBIT' AS direction
    FROM obligations
    UNION ALL SELECT id, reference, lease_id, 'ADJUSTMENT', 'POSTED', effective_date::text, recorded_at, amount_minor::text, direction::text FROM adjustments
    UNION ALL SELECT id, reference, lease_id, 'ALLOCATION', 'POSTED', effective_date::text, recorded_at, allocated_amount_minor::text, 'CREDIT' FROM allocations
    UNION ALL SELECT r.id, r.reference, a.lease_id, 'ALLOCATION_REVERSAL', 'POSTED', r.effective_date::text,
      r.recorded_at, r.amount_minor::text, 'DEBIT' FROM applicable_reversals r JOIN allocations a ON a.id = r.allocation_id
    ${
      organisationWide(scope)
        ? Prisma.sql`
      UNION ALL SELECT id, reference, NULL, 'PAYMENT', 'CONFIRMED', effective_date::text, confirmed_at, amount_minor::text, 'RECEIPT' FROM recognised
      UNION ALL SELECT r.id, r.reference, NULL, 'PAYMENT_REVERSAL', 'POSTED', r.effective_date::text, r.recorded_at,
        r.amount_minor::text, 'COUNTER_ENTRY' FROM applicable_reversals r JOIN recognised p ON p.id = r.payment_id
    `
        : Prisma.empty
    }`;
}

export async function financeRegister(
  scope: FinancialScope,
  cutoff: Cutoff,
  q: Page,
  view: 'ledger' | 'rent' | 'payments',
  id?: string,
) {
  const filter = q.search?.replace(/[\\%_]/g, '\\$&');
  const [result] = await prisma.$queryRaw<
    Array<{ rows: TransactionRow[]; total: number }>
  >(Prisma.sql`
    ${financialProjection(scope, cutoff)},
    records AS (
      SELECT entry.* ${
        organisationWide(scope) && view !== 'rent'
          ? Prisma.sql`,
        ${
          view === 'ledger'
            ? Prisma.sql`ledger_payment.amount_minor::text AS "originalAmount",
          ledger_payment.net::text AS "netRecognisedAmount",`
            : Prisma.empty
        }
        receipt.number AS "receiptNumber", receipt.id AS "receiptId",
        CASE WHEN receipt.id IS NULL THEN NULL WHEN void_event.id IS NULL THEN 'ISSUED' ELSE 'VOID' END AS "receiptStatus",
        replacement.reference AS "replacementPaymentReference",
        prior.reference AS "originalPaymentReference",
        correction.id AS "correctsAdjustmentId",
        reversal.kind::text AS "reversalKind"
      FROM (${register(scope, view)}) entry
      LEFT JOIN receipts receipt ON entry.type='PAYMENT' AND receipt.payment_id=entry.id
        AND receipt.issued_at<=${cutoff.recordedThrough.toISOString()}::timestamptz
        AND (receipt.issued_at AT TIME ZONE 'Africa/Nairobi')::date<=${cutoff.businessDate}::date
      LEFT JOIN receipt_voids void_event ON receipt.id=void_event.receipt_id
        AND void_event.recorded_at<=${cutoff.recordedThrough.toISOString()}::timestamptz
        AND (void_event.recorded_at AT TIME ZONE 'Africa/Nairobi')::date<=${cutoff.businessDate}::date
      LEFT JOIN payments payment ON entry.type='PAYMENT' AND payment.id=entry.id
      LEFT JOIN payment_balances ledger_payment ON ledger_payment.id=payment.id
      LEFT JOIN recognised prior ON prior.id=payment.replaces_payment_id
      LEFT JOIN payments replacement_payment ON replacement_payment.replaces_payment_id=payment.id
      LEFT JOIN recognised replacement ON replacement.id=replacement_payment.id
      LEFT JOIN adjustments adjusted ON entry.type='ADJUSTMENT' AND adjusted.id=entry.id
      LEFT JOIN adjustments correction ON correction.id=adjusted.corrects_id
      LEFT JOIN applicable_reversals reversal ON entry.type='PAYMENT_REVERSAL' AND reversal.id=entry.id
      `
          : Prisma.sql`FROM (${register(scope, view)}) entry`
      }
    ),
    matching AS (
      SELECT * FROM records WHERE true
      ${id ? Prisma.sql`AND id = ${id}` : Prisma.empty}
      ${q.obligationId ? Prisma.sql`AND type = 'ADJUSTMENT' AND EXISTS (
        SELECT 1 FROM adjustments adjustment WHERE adjustment.id = records.id
          AND (adjustment.rent_charge_id = ${q.obligationId} OR adjustment.penalty_entry_id = ${q.obligationId})
      )` : Prisma.empty}
      ${q.kind ? Prisma.sql`AND type = ${q.kind}` : Prisma.empty}
      ${filter ? Prisma.sql`AND reference ILIKE ${'%' + filter + '%'}` : Prisma.empty}
    )
    SELECT coalesce((SELECT jsonb_agg(page) FROM (
        SELECT * FROM matching ORDER BY "effectiveDate" DESC, "recordedAt" DESC, id DESC
        LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}
      ) page), '[]'::jsonb) AS rows, (SELECT count(*)::int FROM matching) AS total
  `);
  const amounts = [
    'amount',
    'originalAmount',
    'netRecognisedAmount',
    'adjusted',
    'allocated',
    'unallocated',
    'outstanding',
  ];
  return {
    rows: (result?.rows ?? []).map((row) => ({
      ...row,
      ...Object.fromEntries(
        amounts.flatMap((key) => {
          const value = row[key];
          return typeof value === 'string' ? [[key, moneyString(value)]] : [];
        }),
      ),
      currency: 'KES',
    })),
    total: result?.total ?? 0,
    page: q.page,
    limit: q.limit,
    ...cutoff,
  };
}
