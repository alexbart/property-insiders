CREATE TABLE "tenant_reference_counters" (
    "year" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,
    CONSTRAINT "tenant_reference_counters_pkey" PRIMARY KEY ("year")
);

INSERT INTO "tenant_reference_counters" ("year", "value")
SELECT split_part("reference", '-', 2)::integer, max(split_part("reference", '-', 3)::integer)
FROM "tenants"
WHERE "reference" ~ '^TEN-[0-9]{4}-[0-9]{4,9}$'
GROUP BY 1;

ALTER TABLE "tenants" ADD COLUMN "identification_country" TEXT;
CREATE UNIQUE INDEX "tenants_identification_scope_key"
ON "tenants" ("identification_type", "identification_country", "identification_number");
