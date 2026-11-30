-- CreateEnum
CREATE TYPE "FinancialCorrectionKind" AS ENUM ('ALLOCATION_REVERSAL', 'PAYMENT_REVERSAL', 'PAYMENT_CORRECTION', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "FinancialCorrectionDisposition" AS ENUM ('APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "receipts" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "issued_by_id" TEXT NOT NULL,
    "replaces_id" TEXT,
    "issue_key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_voids" (
    "id" TEXT NOT NULL,
    "receipt_id" TEXT NOT NULL,
    "reversal_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "receipt_voids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_correction_proposals" (
    "id" TEXT NOT NULL,
    "maker_id" TEXT NOT NULL,
    "kind" "FinancialCorrectionKind" NOT NULL,
    "target_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "instructions" JSONB NOT NULL,
    "preview" JSONB NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "financial_correction_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_correction_decisions" (
    "id" TEXT NOT NULL,
    "proposal_id" TEXT NOT NULL,
    "checker_id" TEXT NOT NULL,
    "disposition" "FinancialCorrectionDisposition" NOT NULL,
    "reason" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "financial_correction_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_correction_executions" (
    "id" TEXT NOT NULL,
    "decision_id" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "financial_correction_executions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "receipts_number_key" ON "receipts"("number");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_payment_id_key" ON "receipts"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_replaces_id_key" ON "receipts"("replaces_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_issue_key_key" ON "receipts"("issue_key");

-- CreateIndex
CREATE INDEX "receipts_tenant_id_issued_at_idx" ON "receipts"("tenant_id", "issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_voids_receipt_id_key" ON "receipt_voids"("receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipt_voids_reversal_id_key" ON "receipt_voids"("reversal_id");

-- CreateIndex
CREATE INDEX "financial_correction_proposals_recorded_at_id_idx" ON "financial_correction_proposals"("recorded_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "financial_correction_proposals_maker_id_idempotency_key_key" ON "financial_correction_proposals"("maker_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "financial_correction_decisions_proposal_id_key" ON "financial_correction_decisions"("proposal_id");

-- CreateIndex
CREATE UNIQUE INDEX "financial_correction_executions_decision_id_key" ON "financial_correction_executions"("decision_id");

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_replaces_id_fkey" FOREIGN KEY ("replaces_id") REFERENCES "receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_voids" ADD CONSTRAINT "receipt_voids_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_voids" ADD CONSTRAINT "receipt_voids_reversal_id_fkey" FOREIGN KEY ("reversal_id") REFERENCES "financial_reversals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_correction_proposals" ADD CONSTRAINT "financial_correction_proposals_maker_id_fkey" FOREIGN KEY ("maker_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_correction_decisions" ADD CONSTRAINT "financial_correction_decisions_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "financial_correction_proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_correction_decisions" ADD CONSTRAINT "financial_correction_decisions_checker_id_fkey" FOREIGN KEY ("checker_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_correction_executions" ADD CONSTRAINT "financial_correction_executions_decision_id_fkey" FOREIGN KEY ("decision_id") REFERENCES "financial_correction_decisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE receipts ADD CONSTRAINT receipt_snapshot_valid CHECK (
  number ~ '^RCT-[0-9]{4}-[0-9]{6}$' AND issue_key ~ '^[0-9a-f]{64}$'
  AND fingerprint ~ '^[0-9a-f]{64}$' AND jsonb_typeof(snapshot) = 'object'
  AND snapshot->>'number' IS NOT DISTINCT FROM number
  AND snapshot->>'paymentId' IS NOT DISTINCT FROM payment_id
  AND snapshot->>'tenantId' IS NOT DISTINCT FROM tenant_id
  AND snapshot->>'issuedById' IS NOT DISTINCT FROM issued_by_id
  AND replaces_id IS DISTINCT FROM id
);

ALTER TABLE financial_correction_proposals ADD CONSTRAINT correction_proposal_snapshot_valid CHECK (
  fingerprint ~ '^[0-9a-f]{64}$' AND jsonb_typeof(instructions) = 'object' AND jsonb_typeof(preview) = 'object'
);

CREATE FUNCTION enforce_financial_correction_separation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM financial_correction_proposals p WHERE p.id = NEW.proposal_id AND p.maker_id = NEW.checker_id) THEN
    RAISE EXCEPTION 'Correction maker and checker must differ' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER financial_correction_decision_separation BEFORE INSERT ON financial_correction_decisions
FOR EACH ROW EXECUTE FUNCTION enforce_financial_correction_separation();

CREATE FUNCTION enforce_approved_financial_execution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM financial_correction_decisions d WHERE d.id = NEW.decision_id AND d.disposition = 'APPROVED') THEN
    RAISE EXCEPTION 'Correction execution requires approval' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER financial_correction_execution_approval BEFORE INSERT ON financial_correction_executions
FOR EACH ROW EXECUTE FUNCTION enforce_approved_financial_execution();
CREATE TRIGGER financial_correction_execution_effective_date BEFORE INSERT ON financial_correction_executions
FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();

CREATE TRIGGER receipts_immutable BEFORE UPDATE OR DELETE ON receipts FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER receipt_voids_immutable BEFORE UPDATE OR DELETE ON receipt_voids FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER financial_correction_proposals_immutable BEFORE UPDATE OR DELETE ON financial_correction_proposals FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER financial_correction_decisions_immutable BEFORE UPDATE OR DELETE ON financial_correction_decisions FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER financial_correction_executions_immutable BEFORE UPDATE OR DELETE ON financial_correction_executions FOR EACH ROW EXECUTE FUNCTION financial_immutable();

CREATE FUNCTION enforce_receipt_void_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM receipts r JOIN financial_reversals v ON v.payment_id = r.payment_id
    WHERE r.id = NEW.receipt_id AND v.id = NEW.reversal_id
  ) THEN
    RAISE EXCEPTION 'A receipt can only be voided by its payment reversal' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER receipt_void_payment_match BEFORE INSERT ON receipt_voids
FOR EACH ROW EXECUTE FUNCTION enforce_receipt_void_payment();
