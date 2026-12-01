-- CreateEnum
CREATE TYPE "WorkCapability" AS ENUM ('READ', 'ASSIGN', 'SCHEDULE', 'EXECUTE', 'VERIFY', 'CANCEL', 'ESTIMATE');

-- CreateEnum
CREATE TYPE "WorkStaffRole" AS ENUM ('PROPERTY_MANAGER', 'CARETAKER');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETION_SUBMITTED', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "property_management_assignments" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "identityRevision" INTEGER NOT NULL,
    "staffRole" "WorkStaffRole" NOT NULL,
    "capabilities" "WorkCapability"[],
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "approvedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedById" TEXT NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "supersedesId" TEXT,

    CONSTRAINT "property_management_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_management_assignment_events" (
    "id" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_management_assignment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_orders" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "buildingId" TEXT,
    "brief" TEXT NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "assignmentId" TEXT,
    "scheduledStart" TIMESTAMPTZ(3),
    "scheduledEnd" TIMESTAMPTZ(3),
    "completionSubmitterId" TEXT,
    "estimateMinor" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_events" (
    "workOrderId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "previousStatus" "WorkOrderStatus",
    "status" "WorkOrderStatus" NOT NULL,
    "details" JSONB NOT NULL,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_events_pkey" PRIMARY KEY ("workOrderId","revision")
);

-- CreateIndex
CREATE UNIQUE INDEX "property_management_assignments_supersedesId_key" ON "property_management_assignments"("supersedesId");

-- CreateIndex
CREATE INDEX "property_management_assignments_userId_propertyId_idx" ON "property_management_assignments"("userId", "propertyId");

-- CreateIndex
CREATE INDEX "property_management_assignment_events_assignmentId_createdA_idx" ON "property_management_assignment_events"("assignmentId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_requestId_key" ON "work_orders"("requestId");

-- CreateIndex
CREATE INDEX "work_orders_propertyId_createdAt_id_idx" ON "work_orders"("propertyId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "work_orders_assignmentId_createdAt_id_idx" ON "work_orders"("assignmentId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "property_management_assignments" ADD CONSTRAINT "property_management_assignments_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "property_management_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_management_assignments" ADD CONSTRAINT "property_management_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_management_assignments" ADD CONSTRAINT "property_management_assignments_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_management_assignments" ADD CONSTRAINT "property_management_assignments_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_management_assignment_events" ADD CONSTRAINT "property_management_assignment_events_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "property_management_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_management_assignment_events" ADD CONSTRAINT "property_management_assignment_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "maintenance_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "property_management_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_completionSubmitterId_fkey" FOREIGN KEY ("completionSubmitterId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE property_management_assignments
  ADD CONSTRAINT work_assignment_valid_interval CHECK ("startsAt" < "endsAt"),
  ADD CONSTRAINT work_assignment_capabilities CHECK (
    'READ' = ANY(capabilities) AND
    ("staffRole" <> 'CARETAKER' OR capabilities <@ ARRAY['READ','EXECUTE']::"WorkCapability"[])
  ),
  ADD CONSTRAINT work_assignment_no_overlap EXCLUDE USING gist
    ("userId" WITH =, "propertyId" WITH =, tstzrange("startsAt", "endsAt", '[)') WITH &&)
    WHERE ("revokedAt" IS NULL);

CREATE FUNCTION operations_guard_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Operations assignment history is retained';
  END IF;
  IF OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL OR
      (to_jsonb(NEW) - 'revokedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'revokedAt') THEN
    RAISE EXCEPTION 'Assignment scope and evidence are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER work_assignment_immutable BEFORE UPDATE OR DELETE ON property_management_assignments
  FOR EACH ROW EXECUTE FUNCTION operations_guard_assignment();

ALTER TABLE work_orders
  ADD CONSTRAINT work_order_brief_length CHECK (char_length(btrim(brief)) BETWEEN 5 AND 1000),
  ADD CONSTRAINT work_order_schedule CHECK (
    ("scheduledStart" IS NULL AND "scheduledEnd" IS NULL AND status IN ('OPEN','CANCELLED'))
    OR ("scheduledStart" IS NOT NULL AND "scheduledEnd" IS NOT NULL
        AND "scheduledStart" < "scheduledEnd" AND "assignmentId" IS NOT NULL)
  ),
  ADD CONSTRAINT work_order_completion_subject CHECK (
    status NOT IN ('COMPLETION_SUBMITTED','COMPLETED') OR "completionSubmitterId" IS NOT NULL
  ),
  ADD CONSTRAINT work_order_estimate_bounds CHECK ("estimateMinor" BETWEEN 0 AND 999999999999999);

CREATE FUNCTION operations_guard_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Work orders are retained';
  END IF;
  IF OLD.status IN ('COMPLETED','CANCELLED') OR NEW.revision <> OLD.revision + 1 OR
      (to_jsonb(NEW) - ARRAY['status','revision','assignmentId','scheduledStart','scheduledEnd',
          'completionSubmitterId','estimateMinor','updatedAt'])
      IS DISTINCT FROM
      (to_jsonb(OLD) - ARRAY['status','revision','assignmentId','scheduledStart','scheduledEnd',
          'completionSubmitterId','estimateMinor','updatedAt']) THEN
    RAISE EXCEPTION 'Immutable work-order attribution or invalid revision';
  END IF;
  IF NOT (
    NEW.status IN (OLD.status,'CANCELLED') OR
    (OLD.status='OPEN' AND NEW.status='SCHEDULED') OR
    (OLD.status='SCHEDULED' AND NEW.status IN ('OPEN','IN_PROGRESS')) OR
    (OLD.status='IN_PROGRESS' AND NEW.status='COMPLETION_SUBMITTED') OR
    (OLD.status='COMPLETION_SUBMITTED' AND NEW.status IN ('IN_PROGRESS','COMPLETED'))
  ) THEN
    RAISE EXCEPTION 'Invalid work-order status transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER work_order_immutable BEFORE UPDATE OR DELETE ON work_orders
  FOR EACH ROW EXECUTE FUNCTION operations_guard_order();
CREATE TRIGGER work_order_event_immutable BEFORE UPDATE OR DELETE ON work_order_events
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER work_assignment_event_immutable BEFORE UPDATE OR DELETE ON property_management_assignment_events
  FOR EACH ROW EXECUTE FUNCTION financial_immutable();

ALTER TABLE property_management_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE property_management_assignment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_order_events ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON property_management_assignments, property_management_assignment_events, work_orders, work_order_events FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON property_management_assignments, property_management_assignment_events, work_orders, work_order_events FROM authenticated;
  END IF;
END;
$$;
