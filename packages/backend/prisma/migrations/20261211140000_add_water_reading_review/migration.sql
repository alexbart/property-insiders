ALTER TABLE water_meter_readings
  ADD COLUMN kind text NOT NULL DEFAULT 'MONTHLY',
  ADD COLUMN lease_id text REFERENCES leases(id),
  ADD CHECK ((kind = 'MONTHLY' AND lease_id IS NULL)
    OR (kind IN ('MOVE_IN', 'MOVE_OUT') AND lease_id IS NOT NULL));
ALTER TABLE water_meter_readings DROP CONSTRAINT water_meter_readings_meter_id_month_key;
CREATE UNIQUE INDEX water_meter_monthly_period_key ON water_meter_readings(meter_id, month) WHERE kind = 'MONTHLY';
CREATE UNIQUE INDEX water_meter_lease_handover_key ON water_meter_readings(lease_id, kind) WHERE lease_id IS NOT NULL;
CREATE INDEX water_meter_readings_meter_id_reading_on_idx ON water_meter_readings(meter_id, reading_on);

CREATE TABLE water_reading_submissions (
  id text PRIMARY KEY,
  meter_id text NOT NULL REFERENCES water_meters(id),
  reading_on date NOT NULL,
  litres integer NOT NULL CHECK (litres >= 0),
  kind text NOT NULL,
  lease_id text REFERENCES leases(id),
  note text,
  photo bytea NOT NULL CHECK (octet_length(photo) BETWEEN 1 AND 700000),
  submitted_by_id text NOT NULL REFERENCES users(id),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decision text,
  reviewed_by_id text REFERENCES users(id),
  reviewed_at timestamptz,
  review_reason text,
  reading_id text UNIQUE REFERENCES water_meter_readings(id),
  CHECK ((kind = 'MONTHLY' AND lease_id IS NULL)
    OR (kind IN ('MOVE_IN', 'MOVE_OUT') AND lease_id IS NOT NULL)),
  CHECK ((decision IS NULL AND reviewed_by_id IS NULL AND reviewed_at IS NULL AND review_reason IS NULL AND reading_id IS NULL)
    OR (decision IS NOT NULL AND decision IN ('APPROVED', 'REJECTED') AND reviewed_by_id IS NOT NULL
      AND reviewed_by_id <> submitted_by_id AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL
      AND length(btrim(review_reason)) > 0 AND ((decision = 'APPROVED') = (reading_id IS NOT NULL))))
);
CREATE INDEX water_reading_submissions_meter_id_submitted_at_idx ON water_reading_submissions(meter_id, submitted_at);
CREATE UNIQUE INDEX water_pending_monthly_key ON water_reading_submissions(meter_id, (extract(year from reading_on)), (extract(month from reading_on)))
  WHERE decision IS NULL AND kind = 'MONTHLY';
CREATE UNIQUE INDEX water_pending_handover_key ON water_reading_submissions(lease_id, kind)
  WHERE decision IS NULL AND lease_id IS NOT NULL;

CREATE TABLE water_tariffs (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  effective_from date NOT NULL,
  minor_per_m3 integer NOT NULL CHECK (minor_per_m3 BETWEEN 0 AND 1000000),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  changed_by_id text NOT NULL REFERENCES users(id),
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, effective_from)
);
ALTER TABLE water_reading_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE water_tariffs ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.protect_water_review_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'water_reading_submissions' THEN
    IF OLD.decision IS NULL AND NEW.decision IS NOT NULL AND
       to_jsonb(OLD) - ARRAY['decision', 'reviewed_by_id', 'reviewed_at', 'review_reason', 'reading_id']
         = to_jsonb(NEW) - ARRAY['decision', 'reviewed_by_id', 'reviewed_at', 'review_reason', 'reading_id'] THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Water review history is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER protect_water_reading_submissions BEFORE UPDATE OR DELETE ON water_reading_submissions
  FOR EACH ROW EXECUTE FUNCTION public.protect_water_review_history();
CREATE TRIGGER protect_water_tariffs BEFORE UPDATE OR DELETE ON water_tariffs
  FOR EACH ROW EXECUTE FUNCTION public.protect_water_review_history();
