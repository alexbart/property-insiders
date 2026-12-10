CREATE TYPE "PublicListingKind" AS ENUM ('RENTAL', 'LAND');
CREATE TYPE "PublicListingStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'WITHDRAWN');
CREATE TABLE "public_listings" (
  "id" TEXT PRIMARY KEY,
  "kind" "PublicListingKind" NOT NULL,
  "status" "PublicListingStatus" NOT NULL DEFAULT 'DRAFT',
  "property_id" TEXT NOT NULL REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "unit_id" TEXT REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "area" TEXT NOT NULL,
  "price" DECIMAL(12,2) NOT NULL CHECK ("price" > 0),
  "acreage" DECIMAL(12,4),
  "photo_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "published_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL,
  CHECK (("kind" = 'RENTAL' AND "unit_id" IS NOT NULL AND "acreage" IS NULL)
      OR ("kind" = 'LAND' AND "unit_id" IS NULL AND "acreage" IS NOT NULL AND "acreage" > 0)),
  CHECK (cardinality("photo_ids") <= 8),
  CHECK ("status" <> 'PUBLISHED' OR "published_at" IS NOT NULL)
);
CREATE INDEX "public_listings_status_published_at_id_idx" ON "public_listings"("status","published_at","id");
CREATE INDEX "public_listings_property_id_idx" ON "public_listings"("property_id");
CREATE INDEX "public_listings_unit_id_idx" ON "public_listings"("unit_id");
CREATE UNIQUE INDEX "public_listings_published_rental" ON "public_listings"("unit_id")
  WHERE "status" = 'PUBLISHED' AND "kind" = 'RENTAL';
CREATE UNIQUE INDEX "public_listings_published_land" ON "public_listings"("property_id")
  WHERE "status" = 'PUBLISHED' AND "kind" = 'LAND';
ALTER TABLE "public_listings" ENABLE ROW LEVEL SECURITY;
