ALTER TABLE maintenance_request_events ADD COLUMN "tenantMessage" TEXT;

ALTER TABLE maintenance_request_events
  ADD CONSTRAINT maintenance_tenant_message_check CHECK (
    "tenantMessage" IS NULL OR (
      status IN ('REJECTED', 'CANCELLED')
      AND char_length(btrim("tenantMessage")) BETWEEN 1 AND 1000
    )
  );
