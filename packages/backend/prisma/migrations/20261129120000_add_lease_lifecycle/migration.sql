ALTER TYPE "UnitStatus" ADD VALUE 'PENDING_VACATION';
ALTER TYPE "UnitStatus" ADD VALUE 'PENDING_INSPECTION';
CREATE TYPE "LeaseType" AS ENUM ('FIXED_TERM', 'PERIODIC');
CREATE TYPE "LeaseStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'EXPIRED', 'TERMINATED', 'CANCELLED');
CREATE TYPE "LeaseDocumentType" AS ENUM ('SIGNED_AGREEMENT', 'RENEWAL_AGREEMENT', 'AMENDMENT', 'HANDOVER', 'TERMINATION_AGREEMENT', 'OTHER');

CREATE TABLE "leases" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "lease_type" "LeaseType" NOT NULL,
    "status" "LeaseStatus" NOT NULL DEFAULT 'DRAFT',
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "actual_end_date" DATE,
    "move_in_date" DATE,
    "signed_date" DATE,
    "monthly_rent" DECIMAL(12,2) NOT NULL,
    "deposit_amount" DECIMAL(12,2) NOT NULL,
    "rent_due_day" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "activated_at" TIMESTAMP(3),
    "terminated_at" TIMESTAMP(3),
    "termination_reason" TEXT,
    "cancellation_reason" TEXT,
    "previous_lease_id" TEXT,
    "notes" TEXT,
    "terms" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "leases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leases_contract_check" CHECK (
      ("lease_type" <> 'FIXED_TERM' OR "end_date" IS NOT NULL) AND
      ("end_date" IS NULL OR "end_date" >= "start_date") AND
      "monthly_rent" >= 0 AND "deposit_amount" >= 0 AND "rent_due_day" BETWEEN 1 AND 31 AND "currency" = 'KES'
    ),
    CONSTRAINT "leases_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "leases_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "leases_previous_lease_id_fkey" FOREIGN KEY ("previous_lease_id") REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "leases_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "leases_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "leases_reference_key" ON "leases"("reference");
CREATE UNIQUE INDEX "leases_previous_lease_id_key" ON "leases"("previous_lease_id");
CREATE INDEX "leases_tenant_id_idx" ON "leases"("tenant_id");
CREATE INDEX "leases_unit_id_idx" ON "leases"("unit_id");
CREATE INDEX "leases_status_start_date_end_date_idx" ON "leases"("status", "start_date", "end_date");

CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "leases" ADD CONSTRAINT "leases_no_committed_overlap"
EXCLUDE USING gist (
  "unit_id" WITH =,
  daterange("start_date", "end_date", '[]') WITH &&
) WHERE ("status" IN ('ACTIVE', 'SCHEDULED'));

CREATE TABLE "lease_reference_counters" (
    "year" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,
    CONSTRAINT "lease_reference_counters_pkey" PRIMARY KEY ("year")
);

CREATE TABLE "lease_documents" (
    "id" TEXT NOT NULL,
    "lease_id" TEXT NOT NULL,
    "document_type" "LeaseDocumentType" NOT NULL,
    "file_name" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lease_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lease_documents_lease_id_fkey" FOREIGN KEY ("lease_id") REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "lease_documents_lease_id_idx" ON "lease_documents"("lease_id");
