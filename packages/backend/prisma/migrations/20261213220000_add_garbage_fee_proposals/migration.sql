CREATE TABLE "garbage_fee_proposals" (
  "id" TEXT PRIMARY KEY,
  "property_id" TEXT NOT NULL REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "month" VARCHAR(7) NOT NULL CHECK ("month" ~ '^[2-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  "fingerprint" CHAR(64) NOT NULL CHECK ("fingerprint" ~ '^[a-f0-9]{64}$'),
  "snapshot" JSONB NOT NULL,
  "prepared_by" TEXT NOT NULL,
  "prepared_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approved_by" TEXT,
  "approved_at" TIMESTAMPTZ(3),
  CONSTRAINT "garbage_fee_proposal_fingerprint_key" UNIQUE ("property_id", "month", "fingerprint"),
  CONSTRAINT "garbage_fee_independent_approval" CHECK (
    ("approved_by" IS NULL AND "approved_at" IS NULL)
    OR ("approved_by" IS NOT NULL AND "approved_at" IS NOT NULL
        AND "approved_by" <> "prepared_by" AND "approved_at" >= "prepared_at")
  )
);
ALTER TABLE "garbage_fee_proposals" ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION garbage_fee_proposal_review_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.approved_by IS NULL AND NEW.approved_by IS NOT NULL
       AND (to_jsonb(OLD) - 'approved_by' - 'approved_at') =
           (to_jsonb(NEW) - 'approved_by' - 'approved_at') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Garbage fee proposals are immutable after review';
END;
$$;

CREATE TRIGGER garbage_fee_proposal_review_only
BEFORE UPDATE OR DELETE ON "garbage_fee_proposals"
FOR EACH ROW EXECUTE FUNCTION garbage_fee_proposal_review_only();
