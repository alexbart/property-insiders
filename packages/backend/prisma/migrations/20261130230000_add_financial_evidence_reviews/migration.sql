-- CreateEnum
CREATE TYPE "FinancialEvidenceKind" AS ENUM ('ATTRIBUTION', 'EXTERNAL_REVERSAL', 'REFUND');

-- CreateEnum
CREATE TYPE "FinancialEvidenceOutcome" AS ENUM ('VERIFIED', 'DISPUTED', 'REJECTED', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "FinancialEvidenceMethod" AS ENUM ('MANUAL_DOCUMENT_REVIEW', 'MANUAL_PROVIDER_PORTAL_REVIEW');

-- AlterTable
ALTER TABLE "receipts" ADD COLUMN     "evidence_review_id" TEXT;

-- AlterTable
ALTER TABLE "financial_correction_proposals" ADD COLUMN     "evidence_review_id" TEXT;

-- CreateTable
CREATE TABLE "financial_evidence_reviews" (
    "id" TEXT NOT NULL,
    "kind" "FinancialEvidenceKind" NOT NULL,
    "outcome" "FinancialEvidenceOutcome" NOT NULL,
    "method" "FinancialEvidenceMethod" NOT NULL,
    "payment_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "reviewer_id" TEXT NOT NULL,
    "document_reference" TEXT NOT NULL,
    "findings" TEXT NOT NULL,
    "reuse_reason" TEXT,
    "provider" TEXT,
    "event_reference" TEXT,
    "event_amount_minor" BIGINT,
    "event_at" TIMESTAMPTZ(3),
    "reviewed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "financial_evidence_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "financial_evidence_reviews_document_reference_idx" ON "financial_evidence_reviews"("document_reference");

-- CreateIndex
CREATE INDEX "financial_evidence_reviews_provider_event_reference_idx" ON "financial_evidence_reviews"("provider", "event_reference");

-- CreateIndex
CREATE INDEX "financial_evidence_reviews_payment_id_kind_reviewed_at_idx" ON "financial_evidence_reviews"("payment_id", "kind", "reviewed_at");

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_evidence_review_id_fkey" FOREIGN KEY ("evidence_review_id") REFERENCES "financial_evidence_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_correction_proposals" ADD CONSTRAINT "financial_correction_proposals_evidence_review_id_fkey" FOREIGN KEY ("evidence_review_id") REFERENCES "financial_evidence_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_evidence_reviews" ADD CONSTRAINT "financial_evidence_reviews_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_evidence_reviews" ADD CONSTRAINT "financial_evidence_reviews_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_evidence_reviews" ADD CONSTRAINT "financial_evidence_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE financial_evidence_reviews ADD CONSTRAINT evidence_scope_check CHECK (
  (kind = 'ATTRIBUTION' AND tenant_id IS NOT NULL AND provider IS NULL AND event_reference IS NULL AND event_amount_minor IS NULL AND event_at IS NULL)
  OR (kind IN ('REFUND', 'EXTERNAL_REVERSAL') AND tenant_id IS NULL AND provider IS NOT DISTINCT FROM 'MPESA'
      AND event_reference IS NOT NULL AND (outcome <> 'VERIFIED' OR
        (event_at IS NOT NULL AND event_amount_minor IS NOT NULL AND event_amount_minor > 0)))
);
CREATE TRIGGER financial_evidence_reviews_immutable BEFORE UPDATE OR DELETE ON financial_evidence_reviews
FOR EACH ROW EXECUTE FUNCTION financial_immutable();

CREATE FUNCTION enforce_receipt_attribution_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM financial_evidence_reviews e
    WHERE e.id = NEW.evidence_review_id AND e.kind = 'ATTRIBUTION' AND e.outcome = 'VERIFIED'
      AND e.payment_id = NEW.payment_id AND e.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Receipt requires verified attribution for the same payment and tenant' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER receipt_attribution_review_binding BEFORE INSERT ON receipts
FOR EACH ROW EXECUTE FUNCTION enforce_receipt_attribution_review();

CREATE FUNCTION enforce_external_correction_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'PAYMENT_REVERSAL' AND NEW.instructions->>'reversalKind' IN ('REFUND', 'EXTERNAL_REVERSAL') THEN
    IF NOT EXISTS (
      SELECT 1 FROM financial_evidence_reviews e
      WHERE e.id = NEW.evidence_review_id AND e.outcome = 'VERIFIED'
        AND e.kind::text = NEW.instructions->>'reversalKind' AND e.payment_id = NEW.target_id
        AND e.reviewer_id <> NEW.maker_id
        AND e.id = NEW.instructions->'external'->>'evidenceReviewId'
    ) THEN
      RAISE EXCEPTION 'External correction requires independently reviewed evidence' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER external_correction_review_binding BEFORE INSERT ON financial_correction_proposals
FOR EACH ROW EXECUTE FUNCTION enforce_external_correction_review();
