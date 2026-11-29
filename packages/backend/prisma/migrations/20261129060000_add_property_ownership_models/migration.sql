-- CreateEnum
CREATE TYPE "PropertyClassification" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'LAND', 'INDUSTRIAL');

-- CreateEnum
CREATE TYPE "PropertyType" AS ENUM ('APARTMENT', 'HOUSE', 'VILLA', 'TOWNHOUSE', 'CONDOMINIUM', 'OFFICE', 'RETAIL', 'WAREHOUSE', 'LAND_PARCEL', 'OTHER');

-- CreateEnum
CREATE TYPE "PropertyStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'PENDING_VERIFICATION', 'ARCHIVED');

-- CreateTable
CREATE TABLE "properties" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "classification" "PropertyClassification" NOT NULL DEFAULT 'RESIDENTIAL',
    "type" "PropertyType" NOT NULL DEFAULT 'APARTMENT',
    "address_line1" TEXT,
    "address_line2" TEXT,
    "city" TEXT,
    "county" TEXT,
    "sub_county" TEXT,
    "postal_code" TEXT,
    "country" TEXT DEFAULT 'Kenya',
    "postal_address_line1" TEXT,
    "postal_address_line2" TEXT,
    "postal_city" TEXT,
    "postal_county" TEXT,
    "postal_postal_code" TEXT,
    "postal_country" TEXT DEFAULT 'Kenya',
    "latitude" DECIMAL(10, 8),
    "longitude" DECIMAL(11, 8),
    "status" "PropertyStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "notes" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "properties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ownership_shares" (
    "id" TEXT NOT NULL,
    "property_id" TEXT NOT NULL,
    "landlord_id" TEXT NOT NULL,
    "percentage" DECIMAL(5, 2) NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3),
    "notes" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ownership_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_media" (
    "id" TEXT NOT NULL,
    "property_id" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "properties_reference_key" ON "properties"("reference");

-- CreateIndex
CREATE INDEX "properties_classification_idx" ON "properties"("classification");
-- CreateIndex
CREATE INDEX "properties_type_idx" ON "properties"("type");
-- CreateIndex
CREATE INDEX "properties_status_idx" ON "properties"("status");
-- CreateIndex
CREATE INDEX "properties_county_idx" ON "properties"("county");
-- CreateIndex
CREATE INDEX "properties_sub_county_idx" ON "properties"("sub_county");
-- CreateIndex
CREATE INDEX "properties_city_idx" ON "properties"("city");
-- CreateIndex
CREATE INDEX "properties_reference_idx" ON "properties"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "ownership_shares_property_id_landlord_id_start_date_key" ON "ownership_shares"("property_id", "landlord_id", "start_date");
-- CreateIndex
CREATE INDEX "ownership_shares_property_id_idx" ON "ownership_shares"("property_id");
-- CreateIndex
CREATE INDEX "ownership_shares_landlord_id_idx" ON "ownership_shares"("landlord_id");
-- CreateIndex
CREATE INDEX "ownership_shares_start_date_idx" ON "ownership_shares"("start_date");
-- CreateIndex
CREATE INDEX "ownership_shares_end_date_idx" ON "ownership_shares"("end_date");

-- CreateIndex
CREATE INDEX "property_media_property_id_idx" ON "property_media"("property_id");

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "properties" ADD CONSTRAINT "properties_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_shares" ADD CONSTRAINT "ownership_shares_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_shares" ADD CONSTRAINT "ownership_shares_landlord_id_fkey" FOREIGN KEY ("landlord_id") REFERENCES "landlords"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ownership_shares" ADD CONSTRAINT "ownership_shares_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_media" ADD CONSTRAINT "property_media_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
