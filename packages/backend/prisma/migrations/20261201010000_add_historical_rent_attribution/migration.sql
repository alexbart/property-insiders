CREATE TYPE "RentAttributionDecision" AS ENUM ('VERIFIED','DISPUTED');

CREATE TABLE rent_attribution_snapshots (
  rent_charge_id text PRIMARY KEY REFERENCES rent_charges(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  unit_id text NOT NULL,
  property_id text NOT NULL,
  building_id text,
  captured_at timestamptz(3) NOT NULL,
  captured_on date NOT NULL,
  requires_review boolean NOT NULL
);

CREATE TABLE rent_attribution_reviews (
  id text PRIMARY KEY,
  rent_charge_id text NOT NULL REFERENCES rent_charges(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  decision "RentAttributionDecision" NOT NULL,
  unit_id text,
  property_id text,
  building_id text,
  period_start date NOT NULL,
  period_end date NOT NULL,
  evidence_reference text NOT NULL,
  reason text NOT NULL,
  actor_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  prior_review_id text UNIQUE REFERENCES rent_attribution_reviews(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  recorded_at timestamptz(3) NOT NULL,
  CHECK (period_start <= period_end AND prior_review_id IS DISTINCT FROM id),
  CHECK ((decision = 'VERIFIED' AND unit_id IS NOT NULL AND property_id IS NOT NULL)
      OR (decision = 'DISPUTED' AND unit_id IS NULL AND property_id IS NULL AND building_id IS NULL))
);
CREATE INDEX rent_attribution_reviews_rent_charge_id_recorded_at_id_idx ON rent_attribution_reviews(rent_charge_id, recorded_at, id);

CREATE TABLE unit_attribution_changes (
  id bigserial PRIMARY KEY,
  unit_id text NOT NULL,
  prior_property_id text NOT NULL,
  next_property_id text NOT NULL,
  prior_building_id text,
  next_building_id text,
  changed_on date NOT NULL,
  recorded_at timestamptz(3) NOT NULL
);
CREATE INDEX unit_attribution_changes_unit_id_changed_on_recorded_at_idx ON unit_attribution_changes(unit_id, changed_on, recorded_at);

DO $$
DECLARE tab text;
DECLARE api_role text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['rent_attribution_snapshots','rent_attribution_reviews','unit_attribution_changes']
  LOOP
    EXECUTE format('CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION financial_immutable()', tab);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tab);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', tab);
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')
    LOOP
      EXECUTE format('REVOKE ALL ON %I FROM %I', tab, api_role);
    END LOOP;
  END LOOP;
END;
$$;

CREATE FUNCTION record_unit_attribution_change() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE captured timestamptz(3) := clock_timestamp();
BEGIN
  INSERT INTO public.unit_attribution_changes
    (unit_id, prior_property_id, next_property_id, prior_building_id, next_building_id, changed_on, recorded_at)
  VALUES (OLD.id, OLD.property_id, NEW.property_id, OLD.building_id, NEW.building_id,
    timezone('Africa/Nairobi', captured)::date, captured);
  RETURN NEW;
END;
$$;
CREATE TRIGGER record_unit_attribution_change AFTER UPDATE OF property_id, building_id ON units
FOR EACH ROW WHEN ((OLD.property_id, OLD.building_id) IS DISTINCT FROM (NEW.property_id, NEW.building_id))
EXECUTE FUNCTION record_unit_attribution_change();

CREATE UNIQUE INDEX rent_attribution_one_initial_review ON rent_attribution_reviews(rent_charge_id) WHERE prior_review_id IS NULL;
