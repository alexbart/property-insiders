CREATE TYPE "ApprovalRequestStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'RETURNED');
CREATE TYPE "ApprovalRequestKind" AS ENUM ('TENANT_ONBOARDING', 'LANDLORD_ONBOARDING', 'VENDOR_ONBOARDING', 'FINANCIAL_REQUISITION');

CREATE TABLE "approval_requests" (
    "id" TEXT PRIMARY KEY,
    "requesterId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "propertyId" TEXT NOT NULL REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "kind" "ApprovalRequestKind" NOT NULL,
    "status" "ApprovalRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "title" VARCHAR(160) NOT NULL,
    "details" VARCHAR(4000) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "approval_requests_requesterId_id_idx" ON "approval_requests"("requesterId", "id");
CREATE INDEX "approval_requests_status_id_idx" ON "approval_requests"("status", "id");
CREATE INDEX "approval_requests_propertyId_idx" ON "approval_requests"("propertyId");

CREATE TABLE "approval_submissions" (
    "requestId" TEXT NOT NULL REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "revision" INTEGER NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "details" VARCHAR(4000) NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("requestId", "revision")
);

CREATE TABLE "approval_attachments" (
    "id" TEXT PRIMARY KEY,
    "requestId" TEXT NOT NULL REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "revision" INTEGER NOT NULL,
    "filename" VARCHAR(120) NOT NULL,
    "mime" VARCHAR(25) NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "size" INTEGER NOT NULL,
    "contents" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "approval_attachment_bytes_check" CHECK ("size" BETWEEN 1 AND 2097152 AND octet_length("contents") = "size"),
    CONSTRAINT "approval_attachment_type_check" CHECK ("mime" IN ('application/pdf', 'image/png', 'image/jpeg'))
);
CREATE INDEX "approval_attachments_requestId_revision_idx" ON "approval_attachments"("requestId", "revision");

CREATE TABLE "approval_events" (
    "id" TEXT PRIMARY KEY,
    "requestId" TEXT NOT NULL REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "actorId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "revision" INTEGER NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "comment" VARCHAR(500),
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "approval_events_requestId_occurredAt_idx" ON "approval_events"("requestId", "occurredAt");
CREATE INDEX "approval_events_actorId_idx" ON "approval_events"("actorId");

-- These tables are reached through the private application connection.
-- RLS denies anonymous and authenticated Supabase Data API access by default.
ALTER TABLE "approval_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_submissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval_events" ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.approval_assert_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Approval history cannot be rewritten' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "approval_events_append_only"
BEFORE UPDATE OR DELETE ON "approval_events"
FOR EACH ROW EXECUTE FUNCTION public.approval_assert_append_only();
CREATE TRIGGER "approval_submissions_append_only"
BEFORE UPDATE OR DELETE ON "approval_submissions"
FOR EACH ROW EXECUTE FUNCTION public.approval_assert_append_only();

CREATE FUNCTION public.approval_protect_submitted_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    request_id TEXT;
    revision_number INTEGER;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'Approval attachments cannot be rewritten' USING ERRCODE = '23514';
    ELSIF TG_OP = 'DELETE' THEN
        request_id := OLD."requestId";
        revision_number := OLD."revision";
    ELSE
        request_id := NEW."requestId";
        revision_number := NEW."revision";
    END IF;
    PERFORM 1 FROM public.approval_requests WHERE id = request_id FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM public.approval_submissions
        WHERE "requestId" = request_id AND "revision" = revision_number
    ) THEN
        RAISE EXCEPTION 'Submitted approval attachments cannot be changed' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "approval_submitted_attachments_immutable"
BEFORE INSERT OR UPDATE OR DELETE ON "approval_attachments"
FOR EACH ROW EXECUTE FUNCTION public.approval_protect_submitted_attachment();
