ALTER TABLE "AuditLog"
    ADD COLUMN "browserFamily" VARCHAR(32),
    ADD COLUMN "browserMajorVersion" INTEGER;
