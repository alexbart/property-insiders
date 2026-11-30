CREATE TABLE "payment_allocation_requests" (
  "actor_id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "payment_id" TEXT NOT NULL REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "fingerprint" TEXT NOT NULL,
  "effective_date" DATE NOT NULL,
  "recorded_at" TIMESTAMPTZ(3) NOT NULL,
  "result" JSONB NOT NULL,
  CONSTRAINT "payment_allocation_requests_pkey" PRIMARY KEY ("actor_id", "key")
);
CREATE INDEX "payment_allocation_requests_payment_id_idx" ON "payment_allocation_requests"("payment_id");
CREATE TRIGGER payment_allocation_requests_immutable BEFORE UPDATE OR DELETE
  ON payment_allocation_requests FOR EACH ROW EXECUTE FUNCTION financial_immutable();
