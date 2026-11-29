-- CreateEnum
CREATE TYPE "BuildingStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "UnitType" AS ENUM ('SINGLE_ROOM', 'BEDSITTER', 'STUDIO', 'ONE_BEDROOM', 'TWO_BEDROOM', 'THREE_BEDROOM', 'FOUR_BEDROOM', 'FIVE_PLUS_BEDROOM', 'APARTMENT', 'HOUSE', 'VILLA', 'OFFICE', 'SHOP', 'WAREHOUSE', 'OTHER');

-- CreateEnum
CREATE TYPE "UnitStatus" AS ENUM ('AVAILABLE', 'OCCUPIED', 'RESERVED', 'UNDER_MAINTENANCE', 'INACTIVE', 'ARCHIVED');

-- CreateTable
CREATE TABLE "buildings" (
    "id" TEXT NOT NULL,
    "property_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reference" TEXT,
    "description" TEXT,
    "floors" INTEGER,
    "address" TEXT,
    "latitude" DECIMAL(10,8),
    "longitude" DECIMAL(11,8),
    "status" "BuildingStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units" (
    "id" TEXT NOT NULL,
    "property_id" TEXT NOT NULL,
    "building_id" TEXT,
    "reference" TEXT NOT NULL,
    "name" TEXT,
    "unitType" "UnitType" NOT NULL,
    "floor" INTEGER,
    "room_number" TEXT,
    "bedrooms" INTEGER,
    "bathrooms" INTEGER,
    "self_contained" BOOLEAN NOT NULL DEFAULT false,
    "has_garden" BOOLEAN NOT NULL DEFAULT false,
    "gender_neutral" BOOLEAN NOT NULL DEFAULT true,
    "students_allowed" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "monthly_rent" DECIMAL(12,2) NOT NULL,
    "deposit_amount" DECIMAL(12,2),
    "status" "UnitStatus" NOT NULL DEFAULT 'AVAILABLE',
    "latitude" DECIMAL(10,8),
    "longitude" DECIMAL(11,8),
    "notes" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "buildings_property_id_idx" ON "buildings"("property_id");
-- CreateIndex
CREATE INDEX "buildings_status_idx" ON "buildings"("status");
-- CreateIndex
CREATE UNIQUE INDEX "buildings_property_id_reference_key" ON "buildings"("property_id", "reference");

-- CreateIndex
CREATE INDEX "units_property_id_idx" ON "units"("property_id");
-- CreateIndex
CREATE INDEX "units_building_id_idx" ON "units"("building_id");
-- CreateIndex
CREATE INDEX "units_status_idx" ON "units"("status");
-- CreateIndex
CREATE INDEX "units_unitType_idx" ON "units"("unitType");
-- CreateIndex
CREATE UNIQUE INDEX "units_property_id_reference_key" ON "units"("property_id", "reference");

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
