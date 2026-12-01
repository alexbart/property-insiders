-- CreateEnum
CREATE TYPE "VendorType" AS ENUM ('INDIVIDUAL', 'ORGANISATION');

-- CreateEnum
CREATE TYPE "VendorStatus" AS ENUM ('PENDING', 'VERIFIED', 'ACTIVE', 'SUSPENDED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "VendorEngagementStatus" AS ENUM ('PLANNED', 'DISPATCHED', 'OUTCOME_RECORDED', 'CLOSED', 'INTERRUPTED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "WorkCapability" ADD VALUE 'VENDOR_READ';
ALTER TYPE "WorkCapability" ADD VALUE 'VENDOR_MANAGE';

-- CreateTable
CREATE TABLE "vendors" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "type" "VendorType" NOT NULL,
    "displayName" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "status" "VendorStatus" NOT NULL DEFAULT 'PENDING',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "verificationVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_property_approvals" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "category" "MaintenanceCategory" NOT NULL,
    "verificationVersion" INTEGER NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "supersedesId" TEXT,

    CONSTRAINT "vendor_property_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_events" (
    "vendorId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "details" JSONB NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_events_pkey" PRIMARY KEY ("vendorId","revision")
);

-- CreateTable
CREATE TABLE "work_order_vendor_engagements" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "vendorReference" TEXT NOT NULL,
    "vendorDisplayName" TEXT NOT NULL,
    "verificationVersion" INTEGER NOT NULL,
    "brief" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "VendorEngagementStatus" NOT NULL DEFAULT 'PLANNED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_order_vendor_engagements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_engagement_events" (
    "engagementId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "previousStatus" "VendorEngagementStatus",
    "status" "VendorEngagementStatus" NOT NULL,
    "details" JSONB NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_engagement_events_pkey" PRIMARY KEY ("engagementId","revision")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendors_reference_key" ON "vendors"("reference");

-- CreateIndex
CREATE INDEX "vendors_createdAt_id_idx" ON "vendors"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_property_approvals_supersedesId_key" ON "vendor_property_approvals"("supersedesId");

-- CreateIndex
CREATE INDEX "vendor_property_approvals_propertyId_category_startsAt_ends_idx" ON "vendor_property_approvals"("propertyId", "category", "startsAt", "endsAt");

-- CreateIndex
CREATE INDEX "vendor_property_approvals_vendorId_id_idx" ON "vendor_property_approvals"("vendorId", "id");

-- CreateIndex
CREATE INDEX "work_order_vendor_engagements_workOrderId_createdAt_id_idx" ON "work_order_vendor_engagements"("workOrderId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "work_order_vendor_engagements_approvalId_createdAt_id_idx" ON "work_order_vendor_engagements"("approvalId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "vendor_property_approvals" ADD CONSTRAINT "vendor_property_approvals_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "vendor_property_approvals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_property_approvals" ADD CONSTRAINT "vendor_property_approvals_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_property_approvals" ADD CONSTRAINT "vendor_property_approvals_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_events" ADD CONSTRAINT "vendor_events_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_events" ADD CONSTRAINT "vendor_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_vendor_engagements" ADD CONSTRAINT "work_order_vendor_engagements_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_vendor_engagements" ADD CONSTRAINT "work_order_vendor_engagements_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "vendor_property_approvals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_engagement_events" ADD CONSTRAINT "vendor_engagement_events_engagementId_fkey" FOREIGN KEY ("engagementId") REFERENCES "work_order_vendor_engagements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_engagement_events" ADD CONSTRAINT "vendor_engagement_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE vendor_property_approvals
  ADD CONSTRAINT vendor_approval_window CHECK ("startsAt" < "endsAt" AND "verificationVersion" > 0),
  ADD CONSTRAINT vendor_approval_no_overlap EXCLUDE USING gist (
    "vendorId" WITH =, "propertyId" WITH =, category WITH =, tstzrange("startsAt", "endsAt", '[)') WITH &&
  ) WHERE ("revokedAt" IS NULL);

CREATE UNIQUE INDEX vendor_one_open_engagement ON work_order_vendor_engagements ("workOrderId")
  WHERE status IN ('PLANNED', 'DISPATCHED', 'OUTCOME_RECORDED');

ALTER TABLE work_order_vendor_engagements ADD CONSTRAINT vendor_engagement_window_check
  CHECK ("startsAt" < "endsAt" AND "verificationVersion" > 0 AND char_length(btrim(brief)) BETWEEN 1 AND 1000);

CREATE FUNCTION guard_vendor_registry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Vendor registry history is retained'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.reference IS DISTINCT FROM OLD.reference
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR NEW.revision <> OLD.revision + 1
  THEN RAISE EXCEPTION 'Immutable vendor identity or invalid revision'; END IF;
  IF NEW.status = 'ACTIVE' AND OLD.status NOT IN ('ACTIVE','VERIFIED') THEN
    RAISE EXCEPTION 'Vendor activation requires verification';
  END IF;
  IF NEW.status = 'VERIFIED' AND NEW."verificationVersion" <> OLD."verificationVersion" + 1 THEN
    RAISE EXCEPTION 'Vendor verification revision is required';
  END IF;
  IF NEW.status NOT IN ('PENDING','VERIFIED') AND
    (to_jsonb(NEW) - ARRAY['status','revision','updatedAt'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','revision','updatedAt']) THEN
    RAISE EXCEPTION 'Vendor identity changes require review';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER vendor_registry_guard BEFORE UPDATE OR DELETE ON vendors
  FOR EACH ROW EXECUTE FUNCTION guard_vendor_registry();

CREATE FUNCTION guard_vendor_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Vendor approval history is retained'; END IF;
  IF OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL OR
     to_jsonb(NEW) - 'revokedAt' IS DISTINCT FROM to_jsonb(OLD) - 'revokedAt'
  THEN RAISE EXCEPTION 'Vendor approvals can only be revoked'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER vendor_approval_guard BEFORE UPDATE OR DELETE ON vendor_property_approvals
  FOR EACH ROW EXECUTE FUNCTION guard_vendor_approval();

CREATE FUNCTION guard_vendor_engagement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Engagement history is retained'; END IF;
  IF NEW.revision <> OLD.revision + 1 OR
    (to_jsonb(NEW) - ARRAY['status','revision','startsAt','endsAt','updatedAt'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','revision','startsAt','endsAt','updatedAt'])
  THEN RAISE EXCEPTION 'Immutable engagement attribution or invalid revision'; END IF;
  IF (NEW."startsAt", NEW."endsAt") IS DISTINCT FROM (OLD."startsAt", OLD."endsAt")
    AND (OLD.status <> 'PLANNED' OR NEW.status <> 'PLANNED')
  THEN RAISE EXCEPTION 'Only an undispatched plan can change its access window'; END IF;
  IF NOT (
    (OLD.status = 'PLANNED' AND NEW.status IN ('PLANNED','DISPATCHED','CANCELLED')) OR
    (OLD.status = 'DISPATCHED' AND NEW.status IN ('OUTCOME_RECORDED','INTERRUPTED')) OR
    (OLD.status = 'OUTCOME_RECORDED' AND NEW.status IN ('CLOSED','INTERRUPTED'))
  ) THEN RAISE EXCEPTION 'Invalid vendor engagement transition'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER vendor_engagement_guard BEFORE UPDATE OR DELETE ON work_order_vendor_engagements
  FOR EACH ROW EXECUTE FUNCTION guard_vendor_engagement();

CREATE TRIGGER vendor_event_immutable BEFORE UPDATE OR DELETE ON vendor_events
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER vendor_engagement_event_immutable BEFORE UPDATE OR DELETE ON vendor_engagement_events
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();

ALTER TABLE vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_property_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_order_vendor_engagements ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_engagement_events ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON vendors,vendor_property_approvals,vendor_events,work_order_vendor_engagements,vendor_engagement_events FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON vendors,vendor_property_approvals,vendor_events,work_order_vendor_engagements,vendor_engagement_events FROM authenticated;
  END IF;
END;
$$;
