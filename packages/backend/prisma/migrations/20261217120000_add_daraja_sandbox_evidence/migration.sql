CREATE TABLE "daraja_sandbox_receipts" (
  "id" TEXT PRIMARY KEY,
  "shortcode" VARCHAR(10) NOT NULL,
  "transaction_code" VARCHAR(32) NOT NULL,
  "amount_minor" BIGINT NOT NULL CHECK ("amount_minor" > 0),
  "transaction_at" TIMESTAMPTZ(3) NOT NULL,
  "account_reference" VARCHAR(80),
  "fingerprint" VARCHAR(64) NOT NULL,
  "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "conflict_at" TIMESTAMPTZ(3)
);

CREATE TABLE "daraja_sandbox_sms" (
  "id" TEXT PRIMARY KEY,
  "receipt_id" TEXT NOT NULL REFERENCES "daraja_sandbox_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "recorded_by" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "text" VARCHAR(1000) NOT NULL,
  "fingerprint" VARCHAR(64) NOT NULL
);

CREATE UNIQUE INDEX "daraja_sandbox_receipts_shortcode_transaction_code_key" ON "daraja_sandbox_receipts"("shortcode", "transaction_code");
CREATE INDEX "daraja_sandbox_receipts_received_at_id_idx" ON "daraja_sandbox_receipts"("received_at", "id");
CREATE UNIQUE INDEX "daraja_sandbox_sms_receipt_id_fingerprint_key" ON "daraja_sandbox_sms"("receipt_id", "fingerprint");
CREATE INDEX "daraja_sandbox_sms_receipt_id_recorded_at_idx" ON "daraja_sandbox_sms"("receipt_id", "recorded_at");
