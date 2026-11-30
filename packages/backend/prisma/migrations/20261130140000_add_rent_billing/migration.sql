-- AlterTable
ALTER TABLE "rent_charges" ADD COLUMN     "billed_unit_id" TEXT,
ADD COLUMN     "billing_snapshot" JSONB,
ADD COLUMN     "system_actor" TEXT,
ALTER COLUMN "actor_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "rent_billing_runs" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "requester_id" TEXT,
    "request_key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "selection" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "rent_billing_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rent_billing_run_items" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "lease_id" TEXT NOT NULL,
    "charge_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "calculation" JSONB NOT NULL,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "rent_billing_run_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rent_billing_runs_request_key_key" ON "rent_billing_runs"("request_key");

-- CreateIndex
CREATE INDEX "rent_billing_runs_requester_id_created_at_idx" ON "rent_billing_runs"("requester_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "rent_billing_run_items_charge_id_key" ON "rent_billing_run_items"("charge_id");

-- CreateIndex
CREATE INDEX "rent_billing_run_items_run_id_status_idx" ON "rent_billing_run_items"("run_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "rent_billing_run_items_run_id_lease_id_key" ON "rent_billing_run_items"("run_id", "lease_id");

-- AddForeignKey
ALTER TABLE "rent_billing_run_items" ADD CONSTRAINT "rent_billing_run_items_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "rent_billing_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rent_billing_run_items" ADD CONSTRAINT "rent_billing_run_items_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "rent_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE rent_charges ADD CONSTRAINT rent_charge_actor_check
  CHECK ((actor_id IS NOT NULL AND system_actor IS NULL)
    OR (actor_id IS NULL AND system_actor IS NOT NULL AND system_actor = 'rent-billing'));
ALTER TABLE rent_charges ADD CONSTRAINT rent_charge_unit_overlap
  EXCLUDE USING gist (billed_unit_id WITH =, daterange(period_start, period_end, '[]') WITH &&)
  WHERE (status = 'POSTED' AND billed_unit_id IS NOT NULL);

CREATE FUNCTION rent_charge_validate_unit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE charge_unit text;
BEGIN
  IF NEW.status <> 'POSTED' THEN RETURN NEW; END IF;
  SELECT unit_id INTO charge_unit FROM leases WHERE id = NEW.lease_id FOR UPDATE;
  PERFORM id FROM units WHERE id = charge_unit FOR UPDATE;
  IF NEW.billed_unit_id IS DISTINCT FROM charge_unit THEN
    RAISE EXCEPTION 'Posted rent requires the actual lease unit';
  END IF;
  IF EXISTS (SELECT 1 FROM rent_charges c JOIN leases l ON l.id = c.lease_id
    WHERE c.billed_unit_id IS NULL AND c.status = 'POSTED' AND l.unit_id = charge_unit
    AND c.period_start <= NEW.period_end AND c.period_end >= NEW.period_start) THEN
    RAISE EXCEPTION 'Posted legacy rent overlaps the billed dates';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rent_charge_validate_unit BEFORE INSERT ON rent_charges
  FOR EACH ROW EXECUTE FUNCTION rent_charge_validate_unit();

ALTER TABLE rent_billing_runs ADD CONSTRAINT billing_run_trigger_check
  CHECK ((trigger = 'SCHEDULED' AND requester_id IS NULL)
    OR (trigger IN ('MANUAL_SINGLE', 'MANUAL_BULK') AND requester_id IS NOT NULL));
ALTER TABLE rent_billing_run_items ADD CONSTRAINT billing_item_outcome_check
  CHECK (status IN ('PENDING','GENERATED','SKIPPED','FAILED')
    AND (status = 'GENERATED') = (charge_id IS NOT NULL) AND attempts >= 0);
