CREATE TABLE "officer_locations" (
    "id" TEXT PRIMARY KEY,
    "name" VARCHAR(100) NOT NULL UNIQUE
);
CREATE TABLE "officer_property_locations" (
    "propertyId" TEXT PRIMARY KEY REFERENCES "properties"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "locationId" TEXT NOT NULL REFERENCES "officer_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "officer_property_locations_locationId_idx" ON "officer_property_locations"("locationId");

CREATE TABLE "officer_scope_grants" (
    "id" TEXT PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "locationId" TEXT REFERENCES "officer_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "propertyId" TEXT REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "reason" VARCHAR(500) NOT NULL,
    "grantedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    CONSTRAINT "officer_scope_target_check" CHECK (
      ("locationId" IS NOT NULL AND "propertyId" IS NULL) OR
      ("propertyId" IS NOT NULL AND "locationId" IS NULL AND "expiresAt" IS NOT NULL)
    ),
    CONSTRAINT "officer_scope_expiry_check" CHECK (
      "expiresAt" IS NULL OR "expiresAt" > "grantedAt"
    )
);
CREATE INDEX "officer_scope_grants_userId_revokedAt_expiresAt_idx" ON "officer_scope_grants"("userId", "revokedAt", "expiresAt");
CREATE INDEX "officer_scope_grants_locationId_idx" ON "officer_scope_grants"("locationId");
CREATE INDEX "officer_scope_grants_propertyId_idx" ON "officer_scope_grants"("propertyId");
