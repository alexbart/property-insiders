ALTER TABLE "penalty_entries"
  ADD COLUMN "assessment_key" TEXT,
  ADD COLUMN "calculation_fingerprint" TEXT,
  ADD COLUMN "calculation_snapshot" JSONB;

CREATE UNIQUE INDEX "penalty_entries_assessment_key_key" ON "penalty_entries"("assessment_key");

ALTER TABLE "penalty_entries" ADD CONSTRAINT "penalty_entries_assessment_evidence_check" CHECK (
  (assessment_key IS NULL AND calculation_fingerprint IS NULL AND calculation_snapshot IS NULL)
  OR (
    assessment_key IS NOT NULL AND assessment_key ~ '^[0-9a-f]{64}$'
    AND calculation_fingerprint IS NOT NULL AND calculation_fingerprint ~ '^[0-9a-f]{64}$'
    AND calculation_snapshot IS NOT NULL AND jsonb_typeof(calculation_snapshot) = 'object'
    AND accrual_date = effective_date - 1
  )
);
