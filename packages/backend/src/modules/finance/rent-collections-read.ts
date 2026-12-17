import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { projection as arrearsProjection } from './arrears-read';
import { billingMonth } from './billing-calculation';
import { moneyString } from './money';

export const collectionFilters = [
  'ALL',
  'PAID',
  'SETTLED',
  'PARTIAL',
  'AWAITING',
  'OVERDUE',
  'OUTSTANDING',
  'REVIEW',
  'UNBILLED',
  'RECENT',
] as const;

type Filter = (typeof collectionFilters)[number];
type Scope = {
  month?: string | undefined;
  propertyId?: string | undefined;
  chargeIds?: string[] | undefined;
  followUps?: boolean | undefined;
  assigneeId?: string | undefined;
};

export function collectionsQuery(scope: Scope, now: Date) {
  const businessDate = nairobiDate(now);
  const todayStart = businessDate + 'T00:00:00+03:00';
  const bounds = scope.month ? billingMonth(scope.month) : undefined;
  const assignedOnly = scope.followUps || scope.assigneeId;
  const taskFilter = Prisma.sql`EXISTS (
    SELECT 1 FROM rent_follow_ups task WHERE task.charge_id = c.id
    ${scope.assigneeId ? Prisma.sql`AND task.assignee_id = ${scope.assigneeId}` : Prisma.empty}
  )`;
  return Prisma.sql`
    ${arrearsProjection(
      {},
      { businessDate, recordedThrough: now },
      {},
      Prisma.sql`
      ${bounds ? Prisma.sql`AND c.period_start <= ${bounds.last}::date AND c.period_end >= ${bounds.first}::date` : Prisma.empty}
      ${scope.chargeIds ? Prisma.sql`AND c.id = ANY(${scope.chargeIds}::text[])` : Prisma.empty}
      ${assignedOnly ? Prisma.sql`AND ${taskFilter}` : Prisma.empty}
    `,
    )},
    collection_rows AS (
      SELECT r.id AS "chargeId", r.lease_id AS "leaseId", r."leaseReference", r."tenantName",
        r."unitReference", r."propertyId", r.property, r.reference,
        r.period_start::text AS "periodStart", r.due_date::text AS "dueDate",
        r.adjusted::text AS billed, r.applied::text AS allocated, r.outstanding::text AS outstanding,
        CASE WHEN NOT r.valid THEN 'REVIEW'
          WHEN r.outstanding = 0 THEN CASE WHEN r.applied = 0 THEN 'SETTLED' ELSE 'PAID' END
          WHEN r.applied > 0 THEN 'PARTIAL' WHEN r.days > 0 THEN 'OVERDUE' ELSE 'AWAITING' END AS status,
        r.valid AND r.days > 0 AND r.outstanding > 0 AS overdue,
        r.valid AND r.outstanding > 0 AS "hasBalance",
        r.valid AND EXISTS (
          SELECT 1 FROM net_allocations n
          WHERE n.rent_charge_id = r.id AND n.net > 0 AND n.recorded_at >= ${todayStart}::timestamptz
        ) AS recent,
        EXISTS (
          SELECT 1 FROM payments pay
          WHERE pay.status = 'PENDING_CONFIRMATION' AND pay.method = 'MPESA'
            AND pay.transaction_at >= (r.period_start::timestamp AT TIME ZONE 'Africa/Nairobi')
            AND (pay.suggested_lease_id = r.lease_id OR
              (pay.suggested_lease_id IS NULL AND pay.suggested_tenant_id = r."tenantId"))
        ) AS "pendingPayment",
        CASE WHEN task.charge_id IS NOT NULL THEN jsonb_build_object(
          'assigneeId', task.assignee_id, 'assignee', coalesce(staff.full_name,staff.email),
          'deadline', task.deadline, 'outcome', task.outcome, 'promisedOn', task.promised_on,
          'revision', task.revision, 'settled', r.valid AND r.outstanding = 0
        ) END AS task,
        CASE WHEN task.assignee_id = ${scope.assigneeId ?? null} THEN tenant.phone_number END AS "contactPhone"
      FROM report r
      LEFT JOIN rent_follow_ups task ON task.charge_id = r.id
      LEFT JOIN users staff ON staff.id = task.assignee_id
      JOIN tenants tenant ON tenant.id = r."tenantId"
      ${
        bounds && !assignedOnly && !scope.chargeIds
          ? Prisma.sql`
      UNION ALL
      SELECT NULL, l.id, l.reference, concat_ws(' ', t.first_name, t.last_name),
        u.reference, p.id, p.name, NULL, greatest(l.start_date,${bounds.first}::date)::text,
        NULL, NULL, NULL, NULL, 'UNBILLED', false, false, false, false, NULL, NULL
      FROM leases l JOIN tenants t ON t.id = l.tenant_id JOIN units u ON u.id = l.unit_id
        JOIN properties p ON p.id = u.property_id
      WHERE l.activated_at IS NOT NULL AND l.status IN ('ACTIVE','TERMINATED','EXPIRED')
        AND l.monthly_rent > 0 AND l.currency = 'KES'
        AND greatest(l.start_date,${bounds.first}::date) <= least(
          ${bounds.last}::date,${businessDate}::date,coalesce(l.actual_end_date,l.end_date,${bounds.last}::date)
        )
        AND NOT EXISTS (SELECT 1 FROM rent c WHERE c.lease_id = l.id)
      `
          : Prisma.empty
      }
    )
  `;
}

const filters: Record<Filter, Prisma.Sql> = {
  ALL: Prisma.empty,
  PAID: Prisma.sql`WHERE status = 'PAID'`,
  SETTLED: Prisma.sql`WHERE status = 'SETTLED'`,
  PARTIAL: Prisma.sql`WHERE status = 'PARTIAL'`,
  AWAITING: Prisma.sql`WHERE status = 'AWAITING'`,
  OVERDUE: Prisma.sql`WHERE overdue`,
  OUTSTANDING: Prisma.sql`WHERE "hasBalance"`,
  REVIEW: Prisma.sql`WHERE status = 'REVIEW' OR "pendingPayment"`,
  UNBILLED: Prisma.sql`WHERE status = 'UNBILLED'`,
  RECENT: Prisma.sql`WHERE recent`,
};

type CollectionRow = {
  billed: string | null;
  allocated: string | null;
  outstanding: string | null;
};

export async function collectionPage(
  scope: Scope,
  now: Date,
  filter: Filter,
  page: number,
  limit: number,
) {
  const [result] = await prisma.$queryRaw<
    Array<{
      rows: CollectionRow[];
      total: number;
      properties: Array<{ id: string; name: string }>;
    }>
  >`
    ${collectionsQuery(scope, now)}, property_rows AS (
      SELECT * FROM collection_rows
      ${scope.propertyId ? Prisma.sql`WHERE "propertyId" = ${scope.propertyId}` : Prisma.empty}
    ), filtered AS (
      SELECT * FROM property_rows ${filters[filter]}
    )
    SELECT (SELECT count(*)::int FROM filtered) AS total,
      coalesce((SELECT jsonb_agg(row) FROM (
        SELECT * FROM filtered ORDER BY overdue DESC, "dueDate", "leaseId", "chargeId"
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      ) row), '[]'::jsonb) AS rows,
      coalesce((SELECT jsonb_agg(choice ORDER BY choice.name, choice.id) FROM (
        SELECT DISTINCT "propertyId" AS id, property AS name FROM collection_rows
        WHERE "propertyId" IS NOT NULL
      ) choice), '[]'::jsonb) AS properties
  `;
  return {
    businessDate: nairobiDate(now),
    total: result?.total ?? 0,
    properties: result?.properties ?? [],
    rows: (result?.rows ?? []).map((row) => ({
      ...row,
      billed: row.billed === null ? null : moneyString(row.billed),
      allocated: row.allocated === null ? null : moneyString(row.allocated),
      outstanding:
        row.outstanding === null ? null : moneyString(row.outstanding),
    })),
  };
}

export async function collectionCounts(scope: Scope, now: Date) {
  const [counts] = await prisma.$queryRaw<
    Array<{
      outstanding: number;
      recent: number;
      overdue: number;
    }>
  >`
    ${collectionsQuery(scope, now)}
    SELECT count(*) FILTER (WHERE "hasBalance")::int AS outstanding,
      count(*) FILTER (WHERE recent)::int AS recent,
      count(*) FILTER (WHERE overdue)::int AS overdue
    FROM collection_rows
  `;
  return counts!;
}
