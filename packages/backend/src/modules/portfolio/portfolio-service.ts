import { Prisma } from '@prisma/client';
import { prisma } from '@lib/prisma';
import { nairobiDate } from '@lib/yearly-reference';
import { rate, scopeSql, total } from './portfolio-metrics';
import type { PortfolioScope } from './portfolio-policy';
import { columns, expiryPeriod, reportDefinition } from './portfolio-reports';
import type { Query, Report } from './portfolio-validation';

export type Row = Record<string, string | number | null>;
export const exportLimit = 5000;
const asOf = () => {
  const now = new Date();
  return {
    now,
    businessDate: nairobiDate(now),
    generatedAt: now.toISOString(),
  };
};

export async function report(
  kind: Report,
  scope: PortfolioScope,
  q: Query,
  exporting = false
) {
  const { now, businessDate, generatedAt } = asOf();
  const limit = exporting ? exportLimit : q.limit;
  const offset = exporting ? 0 : (q.page - 1) * q.limit;
  const order = q.sort === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  const escapedSearch = q.search?.replace(/[\\%_]/g, '\\$&');
  const [result] = await prisma.$queryRaw<
    Array<{ rows: Row[]; total: number }>
  >(Prisma.sql`
    ${scopeSql(scope, q, businessDate, now)},
    records AS (${reportDefinition(kind, q, scope, businessDate)}),
    matching AS (
      SELECT r.* FROM records r
      ${escapedSearch ? Prisma.sql`WHERE to_jsonb(r)::text ILIKE ${'%' + escapedSearch + '%'}` : Prisma.empty}
    ),
    selected AS (
      SELECT * FROM matching
      ORDER BY ${kind === 'lease-expiries' ? Prisma.sql`end_date` : Prisma.sql`reference`} ${order}, id, to_jsonb(matching)::text
      LIMIT ${limit} OFFSET ${offset}
    )
    SELECT coalesce((SELECT jsonb_agg(selected) FROM selected), '[]'::jsonb) AS rows,
      (SELECT count(*)::int FROM matching) AS total
  `);
  return {
    report: kind,
    rows: result?.rows ?? [],
    total: result?.total ?? 0,
    limit,
    page: exporting ? 1 : q.page,
    businessDate,
    generatedAt,
    columns: columns[kind],
  };
}

export async function summary(scope: PortfolioScope, q: Query) {
  const { now, businessDate, generatedAt } = asOf();
  const [metrics] = await prisma.$queryRaw<Row[]>(Prisma.sql`
    ${scopeSql(scope, q, businessDate, now)}
    SELECT
      (SELECT count(*)::int FROM p) AS properties,
      (SELECT count(*)::int FROM p WHERE status = 'ACTIVE') AS active_properties,
      (SELECT count(*)::int FROM p WHERE status = 'PENDING_VERIFICATION') AS pending_properties,
      (SELECT coalesce(sum(buildings), 0)::int FROM building_totals) AS buildings,
      ${total('total')} AS units, ${total('operational')} AS operational, ${total('contractual')} AS contractual,
      ${total('physical')} AS physical, ${total('available')} AS available, ${total('reserved')} AS reserved,
      ${total('inactive')} AS inactive, ${total('maintenance')} AS maintenance, ${total('vacation')} AS pending_vacation,
      ${total('inspection')} AS inspection,
      (${total('operational')} - ${total('available')} - ${total('reserved')}) AS occupied_or_unavailable,
      (${total('operational')} - ${total('available')} - ${total('reserved')} - ${total('physical')}) AS unavailable,
      ${rate(total('contractual'), total('operational'))} AS occupancy_rate,
      ${rate(total('available'), total('operational'))} AS availability_rate,
      round(coalesce(sum(contractual_rent), 0), 2)::text AS contractual_rent,
      round(coalesce(sum(asking_rent), 0), 2)::text AS available_asking_rent,
      (SELECT count(*)::int FROM current_leases) AS active_leases,
      (SELECT count(*)::int FROM l WHERE status = 'SCHEDULED') AS scheduled_leases,
      (SELECT count(*)::int FROM l WHERE status = 'EXPIRED') AS expired_leases,
      (SELECT count(*)::int FROM l WHERE status = 'TERMINATED') AS terminated_leases,
      (SELECT count(*)::int FROM l WHERE ${expiryPeriod(q, businessDate)}) AS upcoming_expiries,
      ${
        scope.ownerUserId
          ? Prisma.sql`
        (SELECT round(coalesce(sum(coalesce(m.contractual_rent, 0) * s.percentage / 100), 0), 2)::text
         FROM shares s JOIN landlords d ON d.id = s.landlord_id JOIN p ON p.id = s.property_id
         LEFT JOIN unit_metrics m ON m.property_id = s.property_id
         WHERE d.user_id = ${scope.ownerUserId} AND d.status = 'ACTIVE') AS projected_share`
          : Prisma.sql`
      (SELECT count(*)::int FROM landlords) AS landlords,
      (SELECT count(*)::int FROM landlords WHERE status = 'ACTIVE') AS active_landlords,
      (SELECT count(*)::int FROM tenants) AS tenants,
      (SELECT count(DISTINCT tenant_id)::int FROM current_leases) AS tenants_with_active_leases,
      (SELECT count(*)::int FROM u WHERE status = 'OCCUPIED' AND NOT EXISTS
        (SELECT 1 FROM e WHERE e.unit_id = u.id)) AS legacy_occupied`
      }
    FROM unit_metrics
  `);

  const classifications = await prisma.$queryRaw<
    Array<{ classification: string; count: number }>
  >(Prisma.sql`
    ${scopeSql(scope, q, businessDate, now)}
    SELECT classification::text, count(*)::int FROM p GROUP BY classification ORDER BY classification
  `);
  const expiryBuckets = await prisma.$queryRaw<Row[]>(Prisma.sql`
    ${scopeSql(scope, q, businessDate, now)}
    SELECT
      count(*) FILTER (WHERE end_date - ${businessDate}::date BETWEEN 0 AND 7)::int AS days_0_7,
      count(*) FILTER (WHERE end_date - ${businessDate}::date BETWEEN 8 AND 30)::int AS days_8_30,
      count(*) FILTER (WHERE end_date - ${businessDate}::date BETWEEN 31 AND 60)::int AS days_31_60,
      count(*) FILTER (WHERE end_date - ${businessDate}::date BETWEEN 61 AND 90)::int AS days_61_90
    FROM l WHERE status IN ('ACTIVE', 'SCHEDULED') AND end_date BETWEEN ${businessDate}::date AND ${businessDate}::date + 90
  `);
  return {
    metrics: metrics ?? {},
    classifications,
    expiryBuckets: expiryBuckets[0] ?? {},
    businessDate,
    generatedAt,
  };
}

export async function filterOptions(scope: PortfolioScope, q: Query) {
  const { now, businessDate } = asOf();
  const [result] = await prisma.$queryRaw<
    Array<{ properties: Row[]; buildings: Row[]; landlords: Row[] }>
  >(Prisma.sql`
    ${scopeSql(scope, { ...q, propertyId: undefined }, businessDate, now)}
    SELECT
      coalesce((SELECT jsonb_agg(pro) FROM (SELECT id, name FROM p ORDER BY name, id LIMIT 100) pro), '[]'::jsonb) AS properties,
      coalesce((SELECT jsonb_agg(bld) FROM (
        SELECT b.id, b.name, b.property_id FROM buildings b JOIN p ON p.id = b.property_id
        ${q.propertyId ? Prisma.sql`WHERE p.id = ${q.propertyId}` : Prisma.empty}
        ORDER BY b.name, b.id LIMIT 100
      ) bld), '[]'::jsonb) AS buildings,
      ${
        scope.ownerUserId
          ? Prisma.sql`'[]'::jsonb`
          : Prisma.sql`coalesce((SELECT jsonb_agg(own)
        FROM (SELECT id, name FROM landlords ORDER BY name, id LIMIT 100) own), '[]'::jsonb)`
      } AS landlords
  `);
  return {
    properties: result?.properties ?? [],
    buildings: result?.buildings ?? [],
    landlords: result?.landlords ?? [],
    optionLimit: 100,
  };
}
