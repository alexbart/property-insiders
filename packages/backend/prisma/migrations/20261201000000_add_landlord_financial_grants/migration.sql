ALTER TABLE landlords ADD COLUMN financial_identity_revision integer NOT NULL DEFAULT 0;

CREATE FUNCTION landlord_financial_identity_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.user_id IS DISTINCT FROM NEW.user_id OR OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.financial_identity_revision := OLD.financial_identity_revision + 1;
  ELSE
    NEW.financial_identity_revision := OLD.financial_identity_revision;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER landlord_financial_identity_revision
BEFORE UPDATE ON landlords FOR EACH ROW EXECUTE FUNCTION landlord_financial_identity_revision();

CREATE TYPE "LandlordFinancialGrantEventKind" AS ENUM ('ISSUED', 'SUSPENDED', 'REVOKED', 'SUPERSEDED');
CREATE TABLE landlord_financial_grants (
  id text PRIMARY KEY,
  landlord_id text NOT NULL REFERENCES landlords(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  identity_revision integer NOT NULL,
  auth_identity text NOT NULL,
  episode_key text NOT NULL,
  episode_start date NOT NULL,
  report_start date NOT NULL,
  report_end date NOT NULL,
  fields text[] NOT NULL,
  dashboard boolean NOT NULL,
  statements boolean NOT NULL,
  export boolean NOT NULL,
  expires_at timestamptz(3) NOT NULL,
  issued_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_by_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  evidence_reference text NOT NULL,
  policy_version text NOT NULL,
  replaces_id text UNIQUE REFERENCES landlord_financial_grants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT landlord_financial_grants_scope_check CHECK (
    episode_start <= report_start AND report_start <= report_end AND issued_at < expires_at
    AND cardinality(fields) > 0 AND array_position(fields, NULL) IS NULL
    AND fields <@ ARRAY['RENT_BILLED','RENT_ADJUSTMENTS','RENT_ALLOCATED','RENT_OUTSTANDING','RENT_OVERDUE']::text[]
    AND (dashboard OR statements) AND (NOT export OR statements)
    AND user_id <> approved_by_id AND replaces_id IS DISTINCT FROM id
  )
);
CREATE INDEX landlord_financial_grants_landlord_id_property_id_idx ON landlord_financial_grants(landlord_id, property_id);
CREATE INDEX landlord_financial_grants_user_id_property_id_idx ON landlord_financial_grants(user_id, property_id);
CREATE TABLE landlord_financial_grant_events (
  id text PRIMARY KEY,
  grant_id text NOT NULL REFERENCES landlord_financial_grants(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind "LandlordFinancialGrantEventKind" NOT NULL,
  actor_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  reason text NOT NULL,
  request_id text NOT NULL,
  recorded_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT landlord_financial_grant_events_grant_id_kind_key UNIQUE (grant_id, kind)
);
CREATE TRIGGER landlord_financial_grants_immutable BEFORE UPDATE OR DELETE ON landlord_financial_grants
FOR EACH ROW EXECUTE FUNCTION financial_immutable();
CREATE TRIGGER landlord_financial_grant_events_immutable BEFORE UPDATE OR DELETE ON landlord_financial_grant_events
FOR EACH ROW EXECUTE FUNCTION financial_immutable();

ALTER TABLE properties ADD COLUMN financial_ownership_revision integer NOT NULL DEFAULT 0;

CREATE FUNCTION bump_financial_ownership_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE properties SET financial_ownership_revision = financial_ownership_revision + 1 WHERE id = NEW.property_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE properties SET financial_ownership_revision = financial_ownership_revision + 1 WHERE id = OLD.property_id;
  ELSIF (OLD.property_id, OLD.landlord_id, OLD.start_date, OLD.end_date, OLD.percentage)
    IS DISTINCT FROM (NEW.property_id, NEW.landlord_id, NEW.start_date, NEW.end_date, NEW.percentage) THEN
    UPDATE properties SET financial_ownership_revision = financial_ownership_revision + 1
      WHERE id IN (OLD.property_id, NEW.property_id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER financial_ownership_revision AFTER INSERT OR UPDATE OR DELETE ON ownership_shares
FOR EACH ROW EXECUTE FUNCTION bump_financial_ownership_revision();

ALTER TABLE landlord_financial_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE landlord_financial_grant_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON landlord_financial_grants, landlord_financial_grant_events FROM PUBLIC;

-- Supabase roles are absent on standalone PostgreSQL development and CI databases.
DO $$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
  LOOP
    EXECUTE format('REVOKE ALL ON landlord_financial_grants, landlord_financial_grant_events FROM %I', api_role);
  END LOOP;
END;
$$;
