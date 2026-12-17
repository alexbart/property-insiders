ALTER TABLE "daraja_sandbox_receipts"
  ADD COLUMN "payment_id" TEXT REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "verified_by_id" TEXT REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "verified_at" TIMESTAMPTZ(3),
  ADD COLUMN "verification_ref" VARCHAR(120),
  ADD CONSTRAINT "daraja_sandbox_receipt_verification_complete" CHECK (
    num_nonnulls("payment_id", "verified_by_id", "verified_at", "verification_ref") IN (0, 4)
  );

CREATE UNIQUE INDEX "daraja_sandbox_receipts_payment_id_key"
  ON "daraja_sandbox_receipts"("payment_id");
