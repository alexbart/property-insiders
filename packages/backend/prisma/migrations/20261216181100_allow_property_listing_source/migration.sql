ALTER TABLE "public_listings"
  DROP CONSTRAINT "public_listings_check",
  ADD CONSTRAINT "public_listings_source_check" CHECK (
    ("kind" = 'RENTAL' AND "unit_id" IS NOT NULL AND "acreage" IS NULL)
    OR ("kind" = 'LAND' AND "unit_id" IS NULL AND "acreage" IS NOT NULL AND "acreage" > 0)
    OR ("kind" = 'PROPERTY' AND "unit_id" IS NULL AND "acreage" IS NULL)
  );

CREATE UNIQUE INDEX "public_listings_published_property" ON "public_listings"("property_id")
  WHERE "status" = 'PUBLISHED' AND "kind" = 'PROPERTY';
