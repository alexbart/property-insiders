CREATE TABLE "deposit_deduction_cases" (
  "id" TEXT PRIMARY KEY,
  "lease_id" TEXT NOT NULL REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "property_id" TEXT NOT NULL REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "tenant_user_id" TEXT,
  "tenant_binding_revision" INTEGER NOT NULL,
  "prepared_by" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "items" JSONB NOT NULL CHECK (jsonb_typeof("items") = 'array'),
  "total_minor" INTEGER NOT NULL CHECK ("total_minor" > 0),
  "photo" BYTEA CHECK (octet_length("photo") BETWEEN 1 AND 700000),
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK ("status" IN ('SUBMITTED','PUBLISHED','DISPUTED','APPROVED','RETURNED')),
  "held_minor" INTEGER CHECK ("held_minor" >= "total_minor"),
  "balance_evidence" TEXT,
  "verified_by" TEXT,
  "verified_at" TIMESTAMPTZ(3),
  "published_at" TIMESTAMPTZ(3),
  "delivered_at" TIMESTAMPTZ(3),
  "delivery_evidence" TEXT,
  "dispute" JSONB,
  "dispute_review" TEXT,
  "reviewed_by" TEXT CHECK ("reviewed_by" <> "prepared_by"),
  "approved_by" TEXT CONSTRAINT "deposit_approval_independence" CHECK ("approved_by" IS NULL OR ("approved_by" <> "prepared_by" AND "approved_by" IS DISTINCT FROM "reviewed_by")),
  "return_reason" TEXT,
  CHECK ("delivered_at" IS NULL OR ("published_at" IS NOT NULL AND "delivered_at" >= "published_at"))
);
CREATE UNIQUE INDEX "deposit_one_open_case" ON "deposit_deduction_cases" ("lease_id") WHERE "status" <> 'RETURNED';
CREATE INDEX "deposit_case_property_cursor" ON "deposit_deduction_cases" ("property_id", "id");
ALTER TABLE "deposit_deduction_cases" ENABLE ROW LEVEL SECURITY;
