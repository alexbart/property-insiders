import { Prisma } from '@prisma/client';
import type { PortfolioScope } from './portfolio-policy';
import type { Query } from './portfolio-validation';

export const occupied = Prisma.sql`u.status IN ('OCCUPIED', 'PENDING_VACATION')`;
export const operational = Prisma.sql`u.status NOT IN ('ARCHIVED', 'INACTIVE')`;
export const available = Prisma.sql`u.status = 'AVAILABLE' AND u.lettable AND e.unit_id IS NULL`;
export const rate = (numerator: Prisma.Sql, denominator: Prisma.Sql) =>
  Prisma.sql`round(100.0 * (${numerator}) / NULLIF((${denominator}), 0), 1)::float8`;

export function scopeSql(
  scope: PortfolioScope,
  q: Query,
  day: string,
  timestamp: Date
) {
  return Prisma.sql`WITH
    shares AS (
      SELECT o.* FROM ownership_shares o JOIN landlords l ON l.id = o.landlord_id
      WHERE o.start_date <= (${timestamp.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND (o.end_date IS NULL OR o.end_date >= (${timestamp.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
    ),
    p AS (
      SELECT p.* FROM properties p WHERE true
        ${
          scope.ownerUserId
            ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM shares s JOIN landlords l ON l.id = s.landlord_id
          WHERE s.property_id = p.id AND l.user_id = ${scope.ownerUserId} AND l.status = 'ACTIVE'
        )`
            : Prisma.empty
        }
        ${q.landlordId ? Prisma.sql`AND EXISTS (SELECT 1 FROM shares WHERE property_id = p.id AND landlord_id = ${q.landlordId})` : Prisma.empty}
        ${q.propertyId ? Prisma.sql`AND p.id = ${q.propertyId}` : Prisma.empty}
        ${q.classification ? Prisma.sql`AND p.classification::text = ${q.classification}` : Prisma.empty}
        ${q.propertyStatus ? Prisma.sql`AND p.status::text = ${q.propertyStatus}` : Prisma.empty}
        ${q.county ? Prisma.sql`AND lower(p.county) = lower(${q.county})` : Prisma.empty}
        ${q.subCounty ? Prisma.sql`AND lower(p.sub_county) = lower(${q.subCounty})` : Prisma.empty}
    ),
    u AS (
      SELECT u.*, (p.status = 'ACTIVE' AND (u.building_id IS NULL OR coalesce(b.status = 'ACTIVE', false))) AS lettable
      FROM units u JOIN p ON p.id = u.property_id
      LEFT JOIN buildings b ON b.id = u.building_id AND b.property_id = p.id WHERE true
        ${q.buildingId ? Prisma.sql`AND u.building_id = ${q.buildingId}` : Prisma.empty}
        ${q.unitType ? Prisma.sql`AND u."unitType"::text = ${q.unitType}` : Prisma.empty}
        ${q.unitStatus ? Prisma.sql`AND u.status::text = ${q.unitStatus}` : Prisma.empty}
    ),
    l AS (SELECT l.* FROM leases l JOIN u ON u.id = l.unit_id),
    current_leases AS (
      SELECT * FROM l WHERE status = 'ACTIVE' AND start_date <= ${day}::date
        AND (end_date IS NULL OR end_date >= ${day}::date)
    ),
    e AS (
      SELECT unit_id, sum(monthly_rent) AS rent FROM current_leases GROUP BY unit_id
    ),
    building_totals AS (
      SELECT b.property_id, count(*)::int AS buildings FROM buildings b JOIN p ON p.id = b.property_id
      WHERE b.status <> 'ARCHIVED'
        ${q.buildingId ? Prisma.sql`AND b.id = ${q.buildingId}` : Prisma.empty}
      GROUP BY b.property_id
    ),
    lease_totals AS (
      SELECT u.property_id, count(*) FILTER (WHERE c.id IS NOT NULL)::int AS active,
        count(*) FILTER (WHERE l.status = 'SCHEDULED')::int AS scheduled,
        coalesce(sum(l.monthly_rent) FILTER (WHERE l.status = 'SCHEDULED' AND l.start_date > ${day}::date), 0) AS scheduled_rent
      FROM l JOIN u ON u.id = l.unit_id LEFT JOIN current_leases c ON c.id = l.id
      GROUP BY u.property_id
    ),
    unit_metrics AS (
      SELECT u.property_id,
        count(*) FILTER (WHERE u.status <> 'ARCHIVED')::int AS total,
        count(*) FILTER (WHERE ${operational})::int AS operational,
        count(*) FILTER (WHERE ${operational} AND e.unit_id IS NOT NULL)::int AS contractual,
        count(*) FILTER (WHERE ${occupied})::int AS physical,
        count(*) FILTER (WHERE ${available})::int AS available,
        count(*) FILTER (WHERE u.status = 'RESERVED')::int AS reserved,
        count(*) FILTER (WHERE u.status = 'INACTIVE')::int AS inactive,
        count(*) FILTER (WHERE u.status = 'UNDER_MAINTENANCE')::int AS maintenance,
        count(*) FILTER (WHERE u.status = 'PENDING_VACATION')::int AS vacation,
        count(*) FILTER (WHERE u.status = 'PENDING_INSPECTION')::int AS inspection,
        coalesce(sum(e.rent), 0) AS contractual_rent,
        coalesce(sum(u.monthly_rent) FILTER (WHERE ${available}), 0) AS asking_rent
      FROM u LEFT JOIN e ON e.unit_id = u.id GROUP BY u.property_id
    )`;
}

export const total = (key: string) => {
  // The callers supply fixed column names from unit_metrics.
  const allowed = [
    'total',
    'operational',
    'contractual',
    'physical',
    'available',
    'reserved',
    'inactive',
    'maintenance',
    'vacation',
    'inspection',
  ];
  if (!allowed.includes(key)) throw new Error('Unknown occupancy metric');
  return Prisma.sql`coalesce(sum(${Prisma.raw(key)}), 0)::int`;
};
