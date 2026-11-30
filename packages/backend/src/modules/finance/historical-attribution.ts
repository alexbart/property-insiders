import { Prisma } from '@prisma/client';

export const attributionModes = [
  'CURRENT_ASSOCIATION',
  'VERIFIED_HISTORICAL',
] as const;
export type AttributionMode = (typeof attributionModes)[number];
export type Attribution = { mode: AttributionMode; recordedThrough: Date };
export const attributionDefault = 'CURRENT_ASSOCIATION' as const;

// The caller supplies a rent charge as c and uses the same recorded-through cutoff for all statement balances.
export function verifiedAttributionJoin(attribution: Attribution) {
  if (attribution.mode !== 'VERIFIED_HISTORICAL') return Prisma.empty;
  const through = attribution.recordedThrough.toISOString();
  return Prisma.sql`
    LEFT JOIN LATERAL (
      SELECT review.id, review.decision, review.property_id, review.unit_id, review.building_id
      FROM rent_attribution_reviews review
      WHERE review.rent_charge_id=c.id AND review.recorded_at<=${through}::timestamptz
      AND NOT EXISTS (
        SELECT 1 FROM rent_attribution_reviews successor
        WHERE successor.prior_review_id=review.id AND successor.recorded_at<=${through}::timestamptz
      )
      ORDER BY review.recorded_at DESC, review.id DESC LIMIT 1
    ) verified_review ON true
    LEFT JOIN rent_attribution_snapshots snapshot ON snapshot.rent_charge_id=c.id
      AND snapshot.captured_at<=${through}::timestamptz
    LEFT JOIN LATERAL (
      SELECT CASE
        WHEN verified_review.decision='VERIFIED' THEN 'VERIFIED_REVIEW'
        WHEN verified_review.decision='DISPUTED' THEN 'DISPUTED'
        WHEN snapshot.rent_charge_id IS NULL THEN 'MISSING_HISTORICAL_ATTRIBUTION'
        WHEN snapshot.requires_review OR EXISTS (
          SELECT 1 FROM unit_attribution_changes change
          WHERE change.unit_id=snapshot.unit_id AND change.recorded_at>snapshot.captured_at
            AND change.recorded_at<=${through}::timestamptz
            AND change.changed_on BETWEEN c.period_start AND c.period_end
        ) THEN 'POSTING_SNAPSHOT_REQUIRES_REVIEW'
        ELSE 'VERIFIED_POSTING_SNAPSHOT' END AS status
    ) attribution_status ON true
    LEFT JOIN LATERAL (
      SELECT attribution_status.status,
        CASE attribution_status.status WHEN 'VERIFIED_REVIEW' THEN verified_review.property_id
          WHEN 'VERIFIED_POSTING_SNAPSHOT' THEN snapshot.property_id END AS property_id,
        CASE attribution_status.status WHEN 'VERIFIED_REVIEW' THEN verified_review.unit_id
          WHEN 'VERIFIED_POSTING_SNAPSHOT' THEN snapshot.unit_id END AS unit_id,
        CASE attribution_status.status WHEN 'VERIFIED_REVIEW' THEN verified_review.building_id
          WHEN 'VERIFIED_POSTING_SNAPSHOT' THEN snapshot.building_id END AS building_id
    ) historical ON true
  `;
}
