-- CreateEnum
CREATE TYPE "RentPostingStatus" AS ENUM ('DRAFT', 'POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('MPESA', 'BANK_TRANSFER', 'CASH', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING_CONFIRMATION', 'REJECTED', 'SUPERSEDED', 'CONFIRMED', 'REVERSED');

-- CreateEnum
CREATE TYPE "AdjustmentDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "ReversalKind" AS ENUM ('INTERNAL', 'ALLOCATION', 'EXTERNAL_REVERSAL', 'REFUND');

-- CreateTable
CREATE TABLE "external_payment_transactions" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "namespace" TEXT NOT NULL,
    "normalized_code" TEXT NOT NULL,
    "quarantined_at" TIMESTAMPTZ(3),
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_reference_sequences" (
    "prefix" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "financial_reference_sequences_pkey" PRIMARY KEY ("prefix","year")
);

-- CreateTable
CREATE TABLE "rent_charges" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "lease_id" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "RentPostingStatus" NOT NULL DEFAULT 'DRAFT',
    "posted_at" TIMESTAMP(3),

    CONSTRAINT "rent_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "external_transaction_id" TEXT,
    "replaces_payment_id" TEXT,
    "method" "PaymentMethod" NOT NULL,
    "transaction_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "active_recognition" BOOLEAN NOT NULL DEFAULT false,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by" TEXT,
    "payer_name" TEXT,
    "payer_phone" TEXT,
    "account_reference" TEXT,
    "notes" TEXT,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "allocated_amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "rent_charge_id" TEXT,
    "penalty_entry_id" TEXT,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "penalty_entries" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "rent_charge_id" TEXT NOT NULL,
    "accrual_date" DATE NOT NULL,
    "principal_minor" BIGINT NOT NULL,
    "rate" DECIMAL(12,8) NOT NULL,
    "policy_version" TEXT NOT NULL,

    CONSTRAINT "penalty_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_adjustments" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "rent_charge_id" TEXT,
    "penalty_entry_id" TEXT,
    "direction" "AdjustmentDirection" NOT NULL,
    "reason" TEXT NOT NULL,
    "corrects_id" TEXT,

    CONSTRAINT "financial_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_reversals" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "effective_date" DATE NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT NOT NULL,
    "payment_id" TEXT,
    "allocation_id" TEXT,
    "caused_by_id" TEXT,
    "reason" TEXT NOT NULL,
    "kind" "ReversalKind" NOT NULL,
    "external_evidence_id" TEXT,

    CONSTRAINT "financial_reversals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_capture_keys" (
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_capture_keys_pkey" PRIMARY KEY ("scope","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "external_payment_transactions_provider_namespace_normalized_key" ON "external_payment_transactions"("provider", "namespace", "normalized_code");

-- CreateIndex
CREATE UNIQUE INDEX "rent_charges_reference_key" ON "rent_charges"("reference");

-- CreateIndex
CREATE INDEX "rent_charges_lease_id_due_date_idx" ON "rent_charges"("lease_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "rent_charges_lease_id_period_start_period_end_key" ON "rent_charges"("lease_id", "period_start", "period_end");

-- CreateIndex
CREATE UNIQUE INDEX "payments_reference_key" ON "payments"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "payments_replaces_payment_id_key" ON "payments"("replaces_payment_id");

-- CreateIndex
CREATE INDEX "payments_external_transaction_id_status_idx" ON "payments"("external_transaction_id", "status");

-- CreateIndex
CREATE INDEX "payments_effective_date_confirmed_at_idx" ON "payments"("effective_date", "confirmed_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_reference_key" ON "payment_allocations"("reference");

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_rent_charge_id_idx" ON "payment_allocations"("rent_charge_id");

-- CreateIndex
CREATE INDEX "payment_allocations_penalty_entry_id_idx" ON "payment_allocations"("penalty_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "penalty_entries_reference_key" ON "penalty_entries"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "penalty_entries_rent_charge_id_accrual_date_key" ON "penalty_entries"("rent_charge_id", "accrual_date");

-- CreateIndex
CREATE UNIQUE INDEX "financial_adjustments_reference_key" ON "financial_adjustments"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "financial_adjustments_corrects_id_key" ON "financial_adjustments"("corrects_id");

-- CreateIndex
CREATE INDEX "financial_adjustments_rent_charge_id_idx" ON "financial_adjustments"("rent_charge_id");

-- CreateIndex
CREATE INDEX "financial_adjustments_penalty_entry_id_idx" ON "financial_adjustments"("penalty_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "financial_reversals_reference_key" ON "financial_reversals"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "financial_reversals_payment_id_key" ON "financial_reversals"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "financial_reversals_allocation_id_key" ON "financial_reversals"("allocation_id");

-- CreateIndex
CREATE UNIQUE INDEX "financial_reversals_external_evidence_id_key" ON "financial_reversals"("external_evidence_id");

-- CreateIndex
CREATE INDEX "financial_reversals_caused_by_id_idx" ON "financial_reversals"("caused_by_id");

-- AddForeignKey
ALTER TABLE "rent_charges" ADD CONSTRAINT "rent_charges_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rent_charges" ADD CONSTRAINT "rent_charges_lease_id_fkey" FOREIGN KEY ("lease_id") REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_external_transaction_id_fkey" FOREIGN KEY ("external_transaction_id") REFERENCES "external_payment_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_replaces_payment_id_fkey" FOREIGN KEY ("replaces_payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_confirmed_by_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_rent_charge_id_fkey" FOREIGN KEY ("rent_charge_id") REFERENCES "rent_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_penalty_entry_id_fkey" FOREIGN KEY ("penalty_entry_id") REFERENCES "penalty_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "penalty_entries" ADD CONSTRAINT "penalty_entries_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "penalty_entries" ADD CONSTRAINT "penalty_entries_rent_charge_id_fkey" FOREIGN KEY ("rent_charge_id") REFERENCES "rent_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_rent_charge_id_fkey" FOREIGN KEY ("rent_charge_id") REFERENCES "rent_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_penalty_entry_id_fkey" FOREIGN KEY ("penalty_entry_id") REFERENCES "penalty_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_adjustments" ADD CONSTRAINT "financial_adjustments_corrects_id_fkey" FOREIGN KEY ("corrects_id") REFERENCES "financial_adjustments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reversals" ADD CONSTRAINT "financial_reversals_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reversals" ADD CONSTRAINT "financial_reversals_external_evidence_id_fkey" FOREIGN KEY ("external_evidence_id") REFERENCES "external_payment_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reversals" ADD CONSTRAINT "financial_reversals_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reversals" ADD CONSTRAINT "financial_reversals_allocation_id_fkey" FOREIGN KEY ("allocation_id") REFERENCES "payment_allocations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_reversals" ADD CONSTRAINT "financial_reversals_caused_by_id_fkey" FOREIGN KEY ("caused_by_id") REFERENCES "financial_reversals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_capture_keys" ADD CONSTRAINT "financial_capture_keys_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity rules Prisma cannot express
ALTER TABLE rent_charges ADD CONSTRAINT rent_charges_money_check CHECK (currency = 'KES' AND amount_minor BETWEEN 1 AND 99999999999999);
ALTER TABLE payments ADD CONSTRAINT payments_money_check CHECK (currency = 'KES' AND amount_minor BETWEEN 1 AND 99999999999999);
ALTER TABLE payment_allocations ADD CONSTRAINT payment_allocations_money_check CHECK (currency = 'KES' AND allocated_amount_minor BETWEEN 1 AND 99999999999999);
ALTER TABLE penalty_entries ADD CONSTRAINT penalty_entries_money_check CHECK (currency = 'KES' AND amount_minor BETWEEN 1 AND 99999999999999);
ALTER TABLE financial_adjustments ADD CONSTRAINT financial_adjustments_money_check CHECK (currency = 'KES' AND amount_minor BETWEEN 1 AND 99999999999999);
ALTER TABLE financial_reversals ADD CONSTRAINT financial_reversals_money_check CHECK (currency = 'KES' AND amount_minor BETWEEN 1 AND 99999999999999);
ALTER TABLE rent_charges ADD CONSTRAINT rent_charges_period_check CHECK (
  period_end >= period_start AND (status = 'POSTED') = (posted_at IS NOT NULL)
);
ALTER TABLE payments ADD CONSTRAINT payments_state_check CHECK (
  (method = 'MPESA') = (external_transaction_id IS NOT NULL) AND
  active_recognition = (status = 'CONFIRMED') AND
  ((status IN ('CONFIRMED', 'REVERSED')) = (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL)) AND
  ((confirmed_at IS NULL) = (confirmed_by IS NULL))
);
CREATE UNIQUE INDEX payments_one_active_recognition ON payments (external_transaction_id)
  WHERE active_recognition AND external_transaction_id IS NOT NULL;
ALTER TABLE external_payment_transactions ADD CONSTRAINT external_normalized_code_check
  CHECK (provider = 'MPESA' AND normalized_code ~ '^[A-Z0-9]{5,32}$');
ALTER TABLE payment_allocations ADD CONSTRAINT allocation_one_target CHECK (num_nonnulls(rent_charge_id, penalty_entry_id) = 1);
ALTER TABLE financial_adjustments ADD CONSTRAINT adjustment_one_target
  CHECK (num_nonnulls(rent_charge_id, penalty_entry_id) = 1 AND length(btrim(reason)) > 0 AND corrects_id IS DISTINCT FROM id);
ALTER TABLE penalty_entries ADD CONSTRAINT penalty_snapshot_check CHECK (
  principal_minor BETWEEN 1 AND 99999999999999 AND rate > 0 AND rate <= 1 AND length(btrim(policy_version)) > 0
);
ALTER TABLE financial_reversals ADD CONSTRAINT reversal_one_target CHECK (
  num_nonnulls(payment_id, allocation_id) = 1 AND length(btrim(reason)) > 0 AND
  (kind = 'ALLOCATION') = (allocation_id IS NOT NULL) AND
  (kind IN ('EXTERNAL_REVERSAL', 'REFUND')) = (external_evidence_id IS NOT NULL) AND
  (caused_by_id IS NULL OR kind = 'ALLOCATION') AND caused_by_id IS DISTINCT FROM id
);

CREATE FUNCTION financial_require_current_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.effective_date <> timezone('Africa/Nairobi', now())::date THEN
    RAISE EXCEPTION 'Financial entries must use the current Nairobi business date';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION financial_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Financial history is append-only';
END;
$$;

CREATE FUNCTION financial_payment_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Financial history is append-only'; END IF;
  IF (to_jsonb(OLD) - ARRAY['status','active_recognition','confirmed_at','confirmed_by','effective_date'])
       IS DISTINCT FROM
     (to_jsonb(NEW) - ARRAY['status','active_recognition','confirmed_at','confirmed_by','effective_date']) THEN
    RAISE EXCEPTION 'Payment capture is immutable';
  END IF;
  IF OLD.status = 'PENDING_CONFIRMATION' AND NEW.status IN ('CONFIRMED','REJECTED','SUPERSEDED') THEN
    IF NEW.status = 'CONFIRMED' AND NEW.effective_date <> timezone('Africa/Nairobi', now())::date THEN
      RAISE EXCEPTION 'Confirmation cannot be backdated';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'CONFIRMED' AND NEW.status = 'REVERSED'
    AND NEW.effective_date = OLD.effective_date AND NEW.confirmed_at = OLD.confirmed_at AND NEW.confirmed_by = OLD.confirmed_by
    AND EXISTS (SELECT 1 FROM financial_reversals WHERE payment_id = OLD.id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Invalid payment transition';
END;
$$;

CREATE TRIGGER payments_lifecycle BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION financial_payment_lifecycle();
CREATE TRIGGER rent_charges_immutable BEFORE UPDATE OR DELETE ON rent_charges FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER rent_charges_effective_date BEFORE INSERT ON rent_charges FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();
CREATE TRIGGER payments_effective_date BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();
CREATE TRIGGER payment_allocations_effective_date BEFORE INSERT ON payment_allocations FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();
CREATE TRIGGER penalty_entries_effective_date BEFORE INSERT ON penalty_entries FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();
CREATE TRIGGER financial_adjustments_effective_date BEFORE INSERT ON financial_adjustments FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();
CREATE TRIGGER financial_reversals_effective_date BEFORE INSERT ON financial_reversals FOR EACH ROW EXECUTE FUNCTION financial_require_current_date();
CREATE TRIGGER payment_allocations_immutable BEFORE UPDATE OR DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER penalty_entries_immutable BEFORE UPDATE OR DELETE ON penalty_entries FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER financial_adjustments_immutable BEFORE UPDATE OR DELETE ON financial_adjustments FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER financial_reversals_immutable BEFORE UPDATE OR DELETE ON financial_reversals FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER financial_capture_keys_immutable BEFORE UPDATE OR DELETE ON financial_capture_keys FOR EACH ROW EXECUTE FUNCTION financial_immutable();
