import { Prisma } from '@prisma/client';
import { available, occupied, rate } from './portfolio-metrics';
import type { PortfolioScope } from './portfolio-policy';
import type { Query, Report } from './portfolio-validation';

const propertyMetrics = Prisma.sql`
  SELECT p.id, p.reference, p.name, p.classification::text, p.county, p.sub_county, p.status::text,
    coalesce(b.buildings, 0) AS buildings,
    coalesce(m.total, 0) AS units, coalesce(m.operational, 0) AS operational,
    coalesce(m.contractual, 0) AS contractual, coalesce(m.physical, 0) AS physical,
    coalesce(m.available, 0) AS available, coalesce(m.reserved, 0) AS reserved,
    coalesce(l.active, 0) AS active_leases, coalesce(l.scheduled, 0) AS scheduled_leases,
    ${rate(Prisma.sql`m.contractual`, Prisma.sql`m.operational`)} AS occupancy_rate,
    round(coalesce(m.contractual_rent, 0), 2)::text AS contractual_rent,
    round(coalesce(m.asking_rent, 0), 2)::text AS available_asking_rent
  FROM p LEFT JOIN unit_metrics m ON m.property_id = p.id
    LEFT JOIN building_totals b ON b.property_id = p.id
    LEFT JOIN lease_totals l ON l.property_id = p.id`;

const unitRecords = Prisma.sql`
  SELECT u.id, u.property_id, u.reference, p.name AS property, b.name AS building, u."unitType"::text AS unit_type, u.status::text,
    u.monthly_rent::text AS asking_rent, (e.unit_id IS NOT NULL)::text AS contractual,
    (${occupied})::text AS physical
  FROM u JOIN p ON p.id = u.property_id LEFT JOIN buildings b ON b.id = u.building_id
  LEFT JOIN e ON e.unit_id = u.id`;

export function expiryPeriod(q: Query, day: string) {
  return Prisma.sql`l.status IN ('ACTIVE', 'SCHEDULED') AND l.end_date >= ${q.from ?? day}::date
    AND l.end_date <= ${q.to ?? day}::date + ${q.to ? 0 : Number(q.window)}::int`;
}

const findings = Prisma.sql`
  SELECT u.id, 'unit' AS entity, u.reference, 'critical' AS severity, 'AVAILABLE_WITH_ACTIVE_LEASE' AS issue FROM u JOIN e ON e.unit_id = u.id WHERE u.status = 'AVAILABLE'
  UNION ALL SELECT u.id, 'unit', u.reference, 'critical', 'ACTIVE_LEASE_ON_ARCHIVED_UNIT' FROM u
    WHERE u.status = 'ARCHIVED' AND EXISTS (SELECT 1 FROM l WHERE l.unit_id = u.id AND l.status = 'ACTIVE')
  UNION ALL SELECT u.id, 'unit', u.reference, 'warning', 'OCCUPIED_WITHOUT_EFFECTIVE_LEASE' FROM u LEFT JOIN e ON e.unit_id = u.id
    WHERE u.status = 'OCCUPIED' AND e.unit_id IS NULL
  UNION ALL SELECT u.id, 'unit', u.reference, 'critical', 'BUILDING_PROPERTY_MISMATCH' FROM u JOIN buildings b ON b.id = u.building_id WHERE b.property_id <> u.property_id
  UNION ALL SELECT a.id, 'lease', a.reference, 'critical', 'OVERLAPPING_COMMITTED_LEASE' FROM l a
    WHERE a.status IN ('ACTIVE', 'SCHEDULED') AND EXISTS (
      SELECT 1 FROM l b WHERE a.id < b.id AND a.unit_id = b.unit_id AND b.status IN ('ACTIVE', 'SCHEDULED')
        AND daterange(a.start_date, a.end_date, '[]') && daterange(b.start_date, b.end_date, '[]')
    )
  UNION ALL SELECT p.id, 'property', p.reference, CASE WHEN sum(s.percentage) > 100 THEN 'critical' ELSE 'warning' END,
      CASE WHEN count(s.id) = 0 THEN 'NO_EFFECTIVE_OWNERSHIP' WHEN sum(s.percentage) > 100 THEN 'OWNERSHIP_OVERALLOCATED' ELSE 'OWNERSHIP_UNDERALLOCATED' END
    FROM p LEFT JOIN shares s ON s.property_id = p.id WHERE p.status <> 'ARCHIVED'
    GROUP BY p.id, p.reference HAVING coalesce(sum(s.percentage), 0) <> 100
  UNION ALL SELECT p.id, 'property', p.reference, 'informational', 'MISSING_COORDINATES' FROM p
    WHERE p.status <> 'ARCHIVED' AND (p.latitude IS NULL OR p.longitude IS NULL)
  UNION ALL SELECT p.id, 'property', p.reference, 'informational', 'MISSING_PHOTOGRAPHS' FROM p
    WHERE p.status <> 'ARCHIVED' AND NOT EXISTS (SELECT 1 FROM property_media m WHERE m.property_id = p.id)
  UNION ALL SELECT t.id, 'tenant', t.reference, 'critical', 'ARCHIVED_TENANT_WITH_COMMITTED_LEASE' FROM tenants t
    WHERE t.status = 'ARCHIVED' AND EXISTS (SELECT 1 FROM l WHERE l.tenant_id = t.id AND l.status IN ('ACTIVE', 'SCHEDULED'))
  UNION ALL SELECT t.id, 'tenant', t.reference, 'informational', 'ACTIVE_TENANT_WITHOUT_EFFECTIVE_LEASE' FROM tenants t
    WHERE t.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM current_leases WHERE tenant_id = t.id)
  UNION ALL SELECT t.id, 'tenant', t.reference, 'informational', 'TENANT_WITHOUT_PORTAL_ACCOUNT' FROM tenants t
    WHERE t.status <> 'ARCHIVED' AND t.user_id IS NULL`;

export function reportDefinition(
  kind: Report,
  q: Query,
  scope: PortfolioScope,
  day: string
): Prisma.Sql {
  switch (kind) {
    case 'properties':
    case 'occupancy':
      return propertyMetrics;
    case 'rental-projections':
      return Prisma.sql`SELECT p.id, p.reference, p.name,
        round(coalesce(m.contractual_rent, 0), 2)::text AS contractual_rent,
        round(coalesce(m.asking_rent, 0), 2)::text AS available_asking_rent,
        round(coalesce(l.scheduled_rent, 0), 2)::text AS scheduled_rent
        FROM p LEFT JOIN unit_metrics m ON m.property_id = p.id LEFT JOIN lease_totals l ON l.property_id = p.id`;
    case 'units':
      return unitRecords;
    case 'vacancies':
      return Prisma.sql`${unitRecords} WHERE ${available}`;
    case 'landlords':
      return Prisma.sql`SELECT d.id, d.name AS reference, d.name, d.status::text,
        count(DISTINCT p.id)::int AS properties
        FROM landlords d LEFT JOIN shares s ON s.landlord_id = d.id LEFT JOIN p ON p.id = s.property_id
        WHERE true ${q.landlordId ? Prisma.sql`AND d.id = ${q.landlordId}` : Prisma.empty}
          ${q.propertyId || q.classification || q.county || q.subCounty || q.propertyStatus ? Prisma.sql`AND p.id IS NOT NULL` : Prisma.empty}
        GROUP BY d.id`;
    case 'tenants':
      return Prisma.sql`SELECT t.id, t.reference, t.first_name, t.last_name, t.status::text,
        (SELECT count(*)::int FROM current_leases WHERE tenant_id = t.id) AS active_leases,
        (t.user_id IS NOT NULL)::text AS linked_account
        FROM tenants t
        ${
          q.propertyId ||
          q.buildingId ||
          q.landlordId ||
          q.unitStatus ||
          q.unitType ||
          q.classification ||
          q.county ||
          q.subCounty ||
          q.propertyStatus
            ? Prisma.sql`WHERE EXISTS (SELECT 1 FROM l WHERE l.tenant_id = t.id)`
            : Prisma.empty
        }`;
    case 'lease-expiries':
      return Prisma.sql`SELECT l.id, l.reference, p.name AS property, u.reference AS unit, l.lease_type::text,
        l.status::text, l.start_date::text, l.end_date::text, l.end_date - ${day}::date AS days_until_expiry
        FROM l JOIN u ON u.id = l.unit_id JOIN p ON p.id = u.property_id WHERE ${expiryPeriod(q, day)}
        ${q.leaseStatus ? Prisma.sql`AND l.status::text = ${q.leaseStatus}` : Prisma.empty}
        ${q.leaseType ? Prisma.sql`AND l.lease_type::text = ${q.leaseType}` : Prisma.empty}`;
    case 'ownership-projections':
      return Prisma.sql`
        SELECT p.id, p.reference, p.name AS property, d.name AS landlord, s.landlord_id,
          sum(s.percentage)::text AS percentage, round(coalesce(m.contractual_rent, 0), 2)::text AS contractual_rent,
          round(coalesce(m.contractual_rent, 0) * sum(s.percentage) / 100, 2)::text AS projected_share,
          coalesce(m.total, 0) AS units, coalesce(b.buildings, 0) AS buildings
        FROM p JOIN shares s ON s.property_id = p.id JOIN landlords d ON d.id = s.landlord_id
        LEFT JOIN unit_metrics m ON m.property_id = p.id
        LEFT JOIN building_totals b ON b.property_id = p.id
        WHERE true
        ${scope.ownerUserId ? Prisma.sql`AND d.user_id = ${scope.ownerUserId} AND d.status = 'ACTIVE'` : Prisma.empty}
        ${q.landlordId ? Prisma.sql`AND d.id = ${q.landlordId}` : Prisma.empty}
        GROUP BY p.id, p.reference, p.name, d.name, s.landlord_id, m.contractual_rent, m.total, b.buildings
        ${
          scope.ownerUserId || q.landlordId
            ? Prisma.empty
            : Prisma.sql`
          UNION ALL SELECT p.id, p.reference, p.name, NULL, NULL,
            (100 - coalesce(sum(s.percentage), 0))::text,
            round(coalesce(m.contractual_rent, 0), 2)::text,
            round(coalesce(m.contractual_rent, 0) * (100 - coalesce(sum(s.percentage), 0)) / 100, 2)::text,
            coalesce(m.total, 0), coalesce(b.buildings, 0)
          FROM p LEFT JOIN shares s ON s.property_id = p.id LEFT JOIN unit_metrics m ON m.property_id = p.id
          LEFT JOIN building_totals b ON b.property_id = p.id
          GROUP BY p.id, p.reference, p.name, m.contractual_rent, m.total, b.buildings HAVING coalesce(sum(s.percentage), 0) < 100`
        }`;
    case 'data-quality':
      return Prisma.sql`SELECT f.*, u.property_id FROM (${findings}) f
        LEFT JOIN u ON f.entity = 'unit' AND u.id = f.id`;
  }
}

export const columns: Record<Report, readonly string[]> = {
  properties: [
    'reference',
    'name',
    'classification',
    'county',
    'sub_county',
    'status',
    'buildings',
    'units',
    'operational',
    'contractual',
    'physical',
    'available',
    'reserved',
    'active_leases',
    'scheduled_leases',
    'occupancy_rate',
    'contractual_rent',
    'available_asking_rent',
  ],
  occupancy: [
    'reference',
    'name',
    'buildings',
    'units',
    'operational',
    'contractual',
    'physical',
    'available',
    'reserved',
    'occupancy_rate',
  ],
  landlords: ['reference', 'status', 'properties'],
  units: [
    'reference',
    'property',
    'building',
    'unit_type',
    'status',
    'asking_rent',
    'contractual',
    'physical',
  ],
  vacancies: [
    'reference',
    'property',
    'building',
    'unit_type',
    'status',
    'asking_rent',
  ],
  tenants: [
    'reference',
    'first_name',
    'last_name',
    'status',
    'active_leases',
    'linked_account',
  ],
  'lease-expiries': [
    'reference',
    'property',
    'unit',
    'lease_type',
    'status',
    'start_date',
    'end_date',
    'days_until_expiry',
  ],
  'rental-projections': [
    'reference',
    'name',
    'contractual_rent',
    'available_asking_rent',
    'scheduled_rent',
  ],
  'ownership-projections': [
    'reference',
    'property',
    'landlord',
    'percentage',
    'units',
    'buildings',
    'contractual_rent',
    'projected_share',
  ],
  'data-quality': ['reference', 'entity', 'severity', 'issue'],
};
