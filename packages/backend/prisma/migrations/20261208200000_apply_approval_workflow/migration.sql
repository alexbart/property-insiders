ALTER TABLE "approval_requests" ADD COLUMN "payload" JSONB;
ALTER TABLE "approval_submissions" ADD COLUMN "payload" JSONB;

CREATE TABLE "approval_applications" (
    "requestId" TEXT PRIMARY KEY REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "revision" INTEGER NOT NULL,
    "entityId" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("requestId", "revision") REFERENCES "approval_submissions"("requestId", "revision") ON DELETE RESTRICT ON UPDATE CASCADE
);
ALTER TABLE "approval_applications" ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER "approval_applications_append_only"
BEFORE UPDATE OR DELETE ON "approval_applications"
FOR EACH ROW EXECUTE FUNCTION public.approval_assert_append_only();
