CREATE TABLE water_meters (
  id text PRIMARY KEY,
  unit_id text NOT NULL REFERENCES units(id),
  serial text NOT NULL UNIQUE,
  assigned_on date NOT NULL,
  opening_litres integer NOT NULL CHECK (opening_litres >= 0),
  retired_on date,
  closing_litres integer CHECK (closing_litres >= opening_litres),
  CHECK ((retired_on IS NULL) = (closing_litres IS NULL)),
  CHECK (retired_on IS NULL OR retired_on >= assigned_on)
);
CREATE UNIQUE INDEX water_meters_active_unit_key ON water_meters(unit_id) WHERE retired_on IS NULL;
CREATE INDEX water_meters_unit_id_idx ON water_meters(unit_id);

CREATE TABLE water_meter_readings (
  id text PRIMARY KEY,
  meter_id text NOT NULL REFERENCES water_meters(id),
  reading_on date NOT NULL,
  month text NOT NULL CHECK (month = to_char(reading_on, 'YYYY-MM')),
  litres integer NOT NULL CHECK (litres >= 0),
  recorded_by_id text NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  note text,
  UNIQUE (meter_id, month)
);
CREATE TABLE water_reading_corrections (
  id text PRIMARY KEY,
  reading_id text NOT NULL REFERENCES water_meter_readings(id),
  previous_litres integer NOT NULL CHECK (previous_litres >= 0),
  proposed_litres integer NOT NULL CHECK (proposed_litres >= 0 AND proposed_litres <> previous_litres),
  reason text NOT NULL CHECK (length(btrim(reason)) > 0),
  proposed_by_id text NOT NULL REFERENCES users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  decision text CHECK (decision IN ('APPROVED', 'REJECTED')),
  decided_by_id text REFERENCES users(id),
  decided_at timestamptz,
  decision_reason text,
  CHECK ((decision IS NULL AND decided_by_id IS NULL AND decided_at IS NULL AND decision_reason IS NULL)
    OR (decision IS NOT NULL AND decided_by_id IS NOT NULL AND decided_by_id <> proposed_by_id
        AND decided_at IS NOT NULL AND decision_reason IS NOT NULL AND length(btrim(decision_reason)) > 0))
);
CREATE UNIQUE INDEX water_reading_corrections_pending_key ON water_reading_corrections(reading_id) WHERE decision IS NULL;
CREATE INDEX water_reading_corrections_reading_id_idx ON water_reading_corrections(reading_id);

ALTER TABLE water_meters ENABLE ROW LEVEL SECURITY;
ALTER TABLE water_meter_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE water_reading_corrections ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.protect_water_meter_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'water_meters' THEN
      IF OLD.retired_on IS NULL AND NEW.retired_on IS NOT NULL
         AND to_jsonb(OLD) - 'retired_on' - 'closing_litres' = to_jsonb(NEW) - 'retired_on' - 'closing_litres' THEN
        RETURN NEW;
      END IF;
    ELSIF TG_TABLE_NAME = 'water_reading_corrections' THEN
      IF OLD.decision IS NULL AND NEW.decision IS NOT NULL
         AND to_jsonb(OLD) - 'decision' - 'decided_by_id' - 'decided_at' - 'decision_reason'
             = to_jsonb(NEW) - 'decision' - 'decided_by_id' - 'decided_at' - 'decision_reason' THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'Water meter history is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER protect_water_meters BEFORE UPDATE OR DELETE ON water_meters
  FOR EACH ROW EXECUTE FUNCTION public.protect_water_meter_history();
CREATE TRIGGER protect_water_meter_readings BEFORE UPDATE OR DELETE ON water_meter_readings
  FOR EACH ROW EXECUTE FUNCTION public.protect_water_meter_history();
CREATE TRIGGER protect_water_reading_corrections BEFORE UPDATE OR DELETE ON water_reading_corrections
  FOR EACH ROW EXECUTE FUNCTION public.protect_water_meter_history();
