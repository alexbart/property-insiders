CREATE TYPE "TenantNoticeStatus" AS ENUM ('SUBMITTED', 'ACCEPTED', 'REJECTED', 'WITHDRAWN');
CREATE TABLE "tenant_notices" (
    "id" TEXT PRIMARY KEY,
    "lease_id" TEXT NOT NULL REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "submitter_id" TEXT NOT NULL,
    "identity_revision" INTEGER NOT NULL,
    "binding_revision" INTEGER NOT NULL,
    "submitted_at" TIMESTAMP(3) NOT NULL,
    "received_on" DATE NOT NULL,
    "earliest_move_out_on" DATE NOT NULL,
    "move_out_on" DATE NOT NULL,
    "status" "TenantNoticeStatus" NOT NULL DEFAULT 'SUBMITTED',
    "decided_at" TIMESTAMP(3),
    "decided_by" TEXT,
    "message" TEXT,
    CONSTRAINT "tenant_notices_period" CHECK ("earliest_move_out_on" = "received_on" + 30 AND "move_out_on" >= "earliest_move_out_on"),
    CONSTRAINT "tenant_notices_decision" CHECK (
      ("status" = 'SUBMITTED' AND "decided_at" IS NULL AND "decided_by" IS NULL AND "message" IS NULL)
      OR ("status" <> 'SUBMITTED' AND "decided_at" IS NOT NULL AND "decided_by" IS NOT NULL)
    )
);
CREATE INDEX "tenant_notices_lease_id_submitted_at_idx" ON "tenant_notices"("lease_id","submitted_at");
CREATE INDEX "tenant_notices_status_submitted_at_idx" ON "tenant_notices"("status","submitted_at");
CREATE UNIQUE INDEX "tenant_notices_one_open_per_lease" ON "tenant_notices"("lease_id") WHERE "status" IN ('SUBMITTED', 'ACCEPTED');
ALTER TABLE "tenant_notices" ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION enforce_tenant_notice_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Tenant notices cannot be deleted';
  END IF;
  IF OLD.status <> 'SUBMITTED' OR NEW.status = 'SUBMITTED'
     OR ROW(OLD.id, OLD.lease_id, OLD.submitter_id, OLD.identity_revision, OLD.binding_revision,
            OLD.submitted_at, OLD.received_on, OLD.earliest_move_out_on, OLD.move_out_on)
     IS DISTINCT FROM
        ROW(NEW.id, NEW.lease_id, NEW.submitter_id, NEW.identity_revision, NEW.binding_revision,
            NEW.submitted_at, NEW.received_on, NEW.earliest_move_out_on, NEW.move_out_on) THEN
    RAISE EXCEPTION 'Invalid tenant notice transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tenant_notice_transition BEFORE UPDATE OR DELETE ON "tenant_notices"
FOR EACH ROW EXECUTE FUNCTION enforce_tenant_notice_transition();
