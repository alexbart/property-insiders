-- CreateEnum
CREATE TYPE "MaintenanceOrigin" AS ENUM ('TENANT', 'INSPECTION');

-- CreateEnum
CREATE TYPE "InspectionStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'SUBMITTED', 'FINALISED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "WorkCapability" ADD VALUE 'INSPECTION_READ';
ALTER TYPE "WorkCapability" ADD VALUE 'INSPECTION_SCHEDULE';
ALTER TYPE "WorkCapability" ADD VALUE 'INSPECTION_EXECUTE';
ALTER TYPE "WorkCapability" ADD VALUE 'INSPECTION_REVIEW';
ALTER TYPE "WorkCapability" ADD VALUE 'INSPECTION_REFER';

-- AlterTable
ALTER TABLE "maintenance_requests" ADD COLUMN     "origin" "MaintenanceOrigin" NOT NULL DEFAULT 'TENANT',
ALTER COLUMN "tenantId" DROP NOT NULL,
ALTER COLUMN "leaseId" DROP NOT NULL,
ALTER COLUMN "unitId" DROP NOT NULL,
ALTER COLUMN "bindingRevision" DROP NOT NULL,
ALTER COLUMN "identityRevision" DROP NOT NULL,
ALTER COLUMN "episode" DROP NOT NULL;

-- CreateTable
CREATE TABLE "inspection_template_versions" (
    "id" TEXT NOT NULL,
    "templateKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "publisherId" TEXT NOT NULL,
    "publishedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspections" (
    "id" TEXT NOT NULL,
    "templateVersionId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "buildingId" TEXT,
    "unitId" TEXT,
    "assignmentId" TEXT NOT NULL,
    "replacesId" TEXT,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "InspectionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "submitterId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_finding_revisions" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "condition" TEXT NOT NULL,
    "severity" TEXT,
    "summary" TEXT NOT NULL,
    "evidenceReference" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_finding_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_events" (
    "inspectionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "previousStatus" "InspectionStatus",
    "status" "InspectionStatus" NOT NULL,
    "details" JSONB NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_events_pkey" PRIMARY KEY ("inspectionId","revision")
);

-- CreateTable
CREATE TABLE "inspection_maintenance_referrals" (
    "id" TEXT NOT NULL,
    "findingId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_maintenance_referrals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inspection_template_versions_templateKey_version_key" ON "inspection_template_versions"("templateKey", "version");

-- CreateIndex
CREATE UNIQUE INDEX "inspections_replacesId_key" ON "inspections"("replacesId");

-- CreateIndex
CREATE INDEX "inspections_propertyId_createdAt_id_idx" ON "inspections"("propertyId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "inspections_assignmentId_createdAt_id_idx" ON "inspections"("assignmentId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "inspection_finding_revisions_inspectionId_itemKey_revision_idx" ON "inspection_finding_revisions"("inspectionId", "itemKey", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_finding_revisions_inspectionId_revision_key" ON "inspection_finding_revisions"("inspectionId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_maintenance_referrals_findingId_key" ON "inspection_maintenance_referrals"("findingId");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_maintenance_referrals_requestId_key" ON "inspection_maintenance_referrals"("requestId");

-- AddForeignKey
ALTER TABLE "inspection_template_versions" ADD CONSTRAINT "inspection_template_versions_publisherId_fkey" FOREIGN KEY ("publisherId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "inspection_template_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "property_management_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_submitterId_fkey" FOREIGN KEY ("submitterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "inspections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_finding_revisions" ADD CONSTRAINT "inspection_finding_revisions_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "inspections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_finding_revisions" ADD CONSTRAINT "inspection_finding_revisions_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_events" ADD CONSTRAINT "inspection_events_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "inspections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_events" ADD CONSTRAINT "inspection_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_maintenance_referrals" ADD CONSTRAINT "inspection_maintenance_referrals_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "inspection_finding_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_maintenance_referrals" ADD CONSTRAINT "inspection_maintenance_referrals_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "maintenance_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_maintenance_referrals" ADD CONSTRAINT "inspection_maintenance_referrals_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_origin_attribution CHECK (
  (origin = 'TENANT' AND "tenantId" IS NOT NULL AND "leaseId" IS NOT NULL AND "unitId" IS NOT NULL
     AND "bindingRevision" IS NOT NULL AND "identityRevision" IS NOT NULL AND episode IS NOT NULL)
  OR
  (origin = 'INSPECTION' AND "tenantId" IS NULL AND "leaseId" IS NULL
     AND "bindingRevision" IS NULL AND "identityRevision" IS NULL AND episode IS NULL)
);

ALTER TABLE property_management_assignments DROP CONSTRAINT work_assignment_capabilities;
ALTER TABLE property_management_assignments ADD CONSTRAINT work_assignment_capabilities CHECK (
  'READ' = ANY(capabilities) AND ("staffRole" <> 'CARETAKER' OR
    capabilities::text[] <@ ARRAY['READ','EXECUTE','INSPECTION_READ','INSPECTION_EXECUTE'])
);

ALTER TABLE inspections ADD CONSTRAINT inspection_valid_window CHECK ("startsAt" < "endsAt"),
  ADD CONSTRAINT inspection_submission_attribution CHECK (
    status NOT IN ('SUBMITTED','FINALISED') OR "submitterId" IS NOT NULL
  );
ALTER TABLE inspection_finding_revisions ADD CONSTRAINT inspection_finding_classification CHECK (
  (condition = 'DEFECT' AND severity IS NOT NULL AND severity IN ('LOW','MEDIUM','HIGH','URGENT') AND length(btrim(summary)) > 0)
  OR (condition = 'SATISFACTORY' AND severity IS NULL)
  OR (condition = 'NOT_APPLICABLE' AND severity IS NULL AND length(btrim(summary)) > 0)
);

CREATE FUNCTION guard_inspection() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Inspections are retained'; END IF;
  IF OLD.status IN ('FINALISED','CANCELLED') OR NEW.revision <> OLD.revision + 1 OR
     (to_jsonb(NEW) - ARRAY['status','revision','assignmentId','startsAt','endsAt','submitterId','updatedAt'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','revision','assignmentId','startsAt','endsAt','submitterId','updatedAt'])
  THEN RAISE EXCEPTION 'Immutable inspection attribution or invalid revision'; END IF;
  IF (NEW."assignmentId", NEW."startsAt", NEW."endsAt") IS DISTINCT FROM
     (OLD."assignmentId", OLD."startsAt", OLD."endsAt")
     AND NOT (OLD.status='SCHEDULED' AND NEW.status='SCHEDULED')
  THEN RAISE EXCEPTION 'Only scheduled inspections can change their booking'; END IF;
  IF NOT (
    (OLD.status='SCHEDULED' AND NEW.status IN ('SCHEDULED','IN_PROGRESS','CANCELLED')) OR
    (OLD.status='IN_PROGRESS' AND NEW.status IN ('IN_PROGRESS','SUBMITTED','CANCELLED')) OR
    (OLD.status='SUBMITTED' AND NEW.status IN ('IN_PROGRESS','FINALISED','CANCELLED'))
  ) THEN RAISE EXCEPTION 'Invalid inspection transition'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inspection_guard BEFORE UPDATE OR DELETE ON inspections
  FOR EACH ROW EXECUTE FUNCTION guard_inspection();

CREATE FUNCTION require_inspection_maintenance_referral() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM inspection_maintenance_referrals r
    JOIN inspection_finding_revisions f ON f.id=r."findingId"
    JOIN inspections i ON i.id=f."inspectionId"
    WHERE r."requestId"=NEW.id AND i.status='FINALISED' AND f.condition='DEFECT'
      AND r."actorId"=NEW."submitterId" AND i."propertyId"=NEW."propertyId"
      AND i."buildingId" IS NOT DISTINCT FROM NEW."buildingId"
      AND i."unitId" IS NOT DISTINCT FROM NEW."unitId"
      AND NOT EXISTS (
        SELECT 1 FROM inspection_finding_revisions newer
        WHERE newer."inspectionId"=f."inspectionId" AND newer."itemKey"=f."itemKey" AND newer.revision>f.revision
      )
  ) THEN RAISE EXCEPTION 'Inspection maintenance requires the matching finalised defect referral'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER maintenance_inspection_referral_required
  AFTER INSERT ON maintenance_requests DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.origin='INSPECTION') EXECUTE FUNCTION require_inspection_maintenance_referral();

CREATE FUNCTION guard_inspection_referral_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM maintenance_requests WHERE id=NEW."requestId" AND origin='INSPECTION') THEN
    RAISE EXCEPTION 'Inspection referral requires an inspection-origin maintenance request';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inspection_referral_origin BEFORE INSERT ON inspection_maintenance_referrals
  FOR EACH ROW EXECUTE FUNCTION guard_inspection_referral_origin();

CREATE TRIGGER inspection_template_immutable BEFORE UPDATE OR DELETE ON inspection_template_versions
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER inspection_findings_immutable BEFORE UPDATE OR DELETE ON inspection_finding_revisions
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER inspection_events_immutable BEFORE UPDATE OR DELETE ON inspection_events
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER inspection_referrals_immutable BEFORE UPDATE OR DELETE ON inspection_maintenance_referrals
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();

ALTER TABLE inspection_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_finding_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_maintenance_referrals ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON inspections,inspection_template_versions,inspection_finding_revisions,inspection_events,inspection_maintenance_referrals FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON inspections,inspection_template_versions,inspection_finding_revisions,inspection_events,inspection_maintenance_referrals FROM authenticated;
  END IF;
END;
$$;

CREATE FUNCTION guard_inspection_finding_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM inspections i
    JOIN inspection_template_versions t ON t.id=i."templateVersionId"
    WHERE i.id=NEW."inspectionId" AND i.status='IN_PROGRESS' AND i.revision=NEW.revision
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.items) item WHERE item->>'key'=NEW."itemKey")
  ) THEN RAISE EXCEPTION 'Finding requires the current execution revision and pinned checklist item'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER inspection_finding_insert_guard BEFORE INSERT ON inspection_finding_revisions
  FOR EACH ROW EXECUTE FUNCTION guard_inspection_finding_insert();
