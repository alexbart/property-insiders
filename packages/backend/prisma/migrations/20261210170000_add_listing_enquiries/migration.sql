ALTER TYPE "WorkCapability" ADD VALUE 'LISTING_ENQUIRY';
CREATE TYPE "ListingEnquiryChannel" AS ENUM ('CALLBACK','EMAIL');
CREATE TYPE "ListingEnquiryStatus" AS ENUM ('NEW','ASSIGNED','IN_PROGRESS','CLOSED');
CREATE TABLE "listing_enquiries" (
  "id" TEXT PRIMARY KEY,
  "listing_id" TEXT NOT NULL REFERENCES "public_listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "property_id" TEXT NOT NULL REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "listing_title" TEXT NOT NULL,
  "listing_kind" "PublicListingKind" NOT NULL,
  "listing_price" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'KES',
  "name" TEXT NOT NULL,
  "channel" "ListingEnquiryChannel" NOT NULL,
  "contact" TEXT NOT NULL,
  "callback_window" TEXT,
  "message" TEXT,
  "request_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "rate_key" TEXT NOT NULL,
  "status" "ListingEnquiryStatus" NOT NULL DEFAULT 'NEW',
  "assignment_id" TEXT REFERENCES "property_management_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "follow_up_at" TIMESTAMP(3),
  "revision" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("channel" = 'CALLBACK' OR "callback_window" IS NULL)
);
CREATE UNIQUE INDEX "listing_enquiries_listing_id_request_key_key" ON "listing_enquiries"("listing_id","request_key");
CREATE INDEX "listing_enquiries_property_id_status_created_at_idx" ON "listing_enquiries"("property_id","status","created_at");
CREATE INDEX "listing_enquiries_assignment_id_created_at_idx" ON "listing_enquiries"("assignment_id","created_at");
CREATE INDEX "listing_enquiries_rate_key_created_at_idx" ON "listing_enquiries"("rate_key","created_at");
CREATE TABLE "listing_enquiry_events" (
  "id" TEXT PRIMARY KEY,
  "enquiry_id" TEXT NOT NULL REFERENCES "listing_enquiries"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL,
  "action" TEXT NOT NULL,
  "actor_id" TEXT,
  "outcome" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "listing_enquiry_events_enquiry_id_revision_key" ON "listing_enquiry_events"("enquiry_id","revision");
ALTER TABLE "listing_enquiries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "listing_enquiry_events" ENABLE ROW LEVEL SECURITY;
