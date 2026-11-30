ALTER TABLE "payments"
  ADD COLUMN "paybill_number" TEXT,
  ADD COLUMN "suggested_tenant_id" TEXT,
  ADD COLUMN "suggested_lease_id" TEXT;
ALTER TABLE "payments" ADD CONSTRAINT "payments_suggested_tenant_id_fkey"
  FOREIGN KEY ("suggested_tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_suggested_lease_id_fkey"
  FOREIGN KEY ("suggested_lease_id") REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX payments_mpesa_capture_queue ON payments (status, recorded_at DESC, id DESC) WHERE method = 'MPESA';
