import type { Prisma } from '@prisma/client';

export async function findDarajaLeaseMatches(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  reference: string | null,
  transactionAt: Date,
) {
  const account = reference?.toLowerCase().replace(/\s/g, '');
  if (!account) return [];
  return tx.$queryRaw<Array<{
            id: string; reference: string; tenantId: string; phone: string; alternativePhone: string | null;
            firstName: string; middleName: string | null; lastName: string;
          }>>`
            SELECT l.id, l.reference, t.id AS "tenantId", t.phone_number AS phone,
                   t.alternative_phone AS "alternativePhone",
                   t.first_name AS "firstName", t.middle_name AS "middleName", t.last_name AS "lastName"
            FROM leases l
            JOIN units u ON u.id = l.unit_id
            JOIN properties p ON p.id = u.property_id
            JOIN tenants t ON t.id = l.tenant_id
            WHERE l.activated_at <= ${transactionAt}
              AND l.status IN ('ACTIVE', 'EXPIRED', 'TERMINATED')
              AND l.start_date <= (${transactionAt} AT TIME ZONE 'Africa/Nairobi')::date
              AND (COALESCE(l.actual_end_date, l.end_date) IS NULL
                OR COALESCE(l.actual_end_date, l.end_date) >= (${transactionAt} AT TIME ZONE 'Africa/Nairobi')::date)
              AND (
                regexp_replace(lower(l.reference), '[[:space:]]', '', 'g') = ${account}
                OR regexp_replace(lower(u.reference), '[[:space:]]', '', 'g') = ${account}
                OR regexp_replace(lower(p.name || substring(u.reference from '/[0-9]+$')), '[[:space:]]', '', 'g') = ${account}
              )
            LIMIT 2
          `;
}
