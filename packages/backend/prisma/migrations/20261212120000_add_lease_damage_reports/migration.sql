CREATE TABLE "lease_damage_reports" (
    "id" TEXT PRIMARY KEY,
    "lease_id" TEXT NOT NULL REFERENCES "leases"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "description" TEXT NOT NULL CHECK (char_length("description") BETWEEN 3 AND 2000),
    "recorded_by" TEXT NOT NULL,
    "recorder" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "photo" BYTEA NOT NULL CHECK (octet_length("photo") BETWEEN 1 AND 700000)
);
CREATE INDEX "lease_damage_reports_lease_id_recorded_at_id_idx"
    ON "lease_damage_reports"("lease_id", "recorded_at", "id");
ALTER TABLE "lease_damage_reports" ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION prevent_lease_damage_report_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Lease damage reports are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER lease_damage_reports_immutable
BEFORE UPDATE OR DELETE ON "lease_damage_reports"
FOR EACH ROW EXECUTE FUNCTION prevent_lease_damage_report_mutation();
