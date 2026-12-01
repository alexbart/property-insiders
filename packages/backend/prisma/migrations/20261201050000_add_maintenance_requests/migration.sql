-- CreateEnum
CREATE TYPE "MaintenanceStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED', 'READY_FOR_WORK_ORDER');

-- CreateEnum
CREATE TYPE "MaintenanceCategory" AS ENUM ('PLUMBING', 'ELECTRICAL', 'STRUCTURAL', 'SECURITY', 'OTHER');

-- CreateEnum
CREATE TYPE "MaintenancePriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "maintenance_binding_revision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "maintenance_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "leaseId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "buildingId" TEXT,
    "submitterId" TEXT NOT NULL,
    "bindingRevision" INTEGER NOT NULL,
    "identityRevision" INTEGER NOT NULL,
    "episode" JSONB NOT NULL,
    "submissionKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "MaintenanceCategory" NOT NULL,
    "priority" "MaintenancePriority" NOT NULL DEFAULT 'NORMAL',
    "status" "MaintenanceStatus" NOT NULL DEFAULT 'SUBMITTED',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "maintenance_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_request_events" (
    "requestId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "requestCorrelationId" TEXT NOT NULL,
    "previousStatus" "MaintenanceStatus",
    "status" "MaintenanceStatus" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "maintenance_request_events_pkey" PRIMARY KEY ("requestId","revision")
);

-- CreateIndex
CREATE INDEX "maintenance_requests_tenantId_submitterId_createdAt_id_idx" ON "maintenance_requests"("tenantId", "submitterId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "maintenance_requests_propertyId_status_createdAt_id_idx" ON "maintenance_requests"("propertyId", "status", "createdAt", "id");

-- CreateIndex
CREATE INDEX "maintenance_requests_createdAt_id_idx" ON "maintenance_requests"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_requests_submitterId_submissionKey_key" ON "maintenance_requests"("submitterId", "submissionKey");

-- AddForeignKey
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_leaseId_fkey" FOREIGN KEY ("leaseId") REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_submitterId_fkey" FOREIGN KEY ("submitterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_request_events" ADD CONSTRAINT "maintenance_request_events_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "maintenance_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_request_events" ADD CONSTRAINT "maintenance_request_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE FUNCTION maintenance_bump_binding_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    NEW.maintenance_binding_revision := OLD.maintenance_binding_revision + 1;
  ELSE
    NEW.maintenance_binding_revision := OLD.maintenance_binding_revision;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER maintenance_tenant_binding_revision
BEFORE UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION maintenance_bump_binding_revision();

CREATE FUNCTION maintenance_guard_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Maintenance requests are retained';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','category','priority','revision','updatedAt'])
      IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','category','priority','revision','updatedAt'])
     OR NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'Immutable maintenance attribution or invalid revision';
  END IF;
  IF NOT (
      (OLD.status = 'SUBMITTED' AND NEW.status IN ('UNDER_REVIEW','CANCELLED')) OR
      (OLD.status = 'UNDER_REVIEW' AND NEW.status IN ('UNDER_REVIEW','APPROVED','REJECTED','CANCELLED')) OR
      (OLD.status = 'APPROVED' AND NEW.status = 'READY_FOR_WORK_ORDER')
  ) THEN
    RAISE EXCEPTION 'Invalid maintenance status transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER maintenance_immutable_request
BEFORE UPDATE OR DELETE ON maintenance_requests FOR EACH ROW EXECUTE FUNCTION maintenance_guard_request();
CREATE TRIGGER maintenance_immutable_event
BEFORE UPDATE OR DELETE ON maintenance_request_events FOR EACH ROW EXECUTE FUNCTION financial_immutable();

ALTER TABLE maintenance_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_request_events ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON maintenance_requests, maintenance_request_events FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON maintenance_requests, maintenance_request_events FROM authenticated;
  END IF;
END;
$$;

ALTER TABLE users ADD COLUMN maintenance_identity_revision integer NOT NULL DEFAULT 0;
CREATE FUNCTION maintenance_bump_identity_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.supabase_id IS DISTINCT FROM OLD.supabase_id THEN
    NEW.maintenance_identity_revision := OLD.maintenance_identity_revision + 1;
  ELSE
    NEW.maintenance_identity_revision := OLD.maintenance_identity_revision;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER maintenance_user_identity_revision
BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION maintenance_bump_identity_revision();
