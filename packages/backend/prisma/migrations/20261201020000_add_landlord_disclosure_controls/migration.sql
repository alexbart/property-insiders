CREATE TABLE landlord_disclosure_revision (
  id integer PRIMARY KEY CHECK (id = 1),
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO landlord_disclosure_revision(id) VALUES (1);

CREATE TABLE landlord_disclosure_identities (
  id text PRIMARY KEY,
  landlord_id text NOT NULL REFERENCES landlords(id) ON DELETE RESTRICT,
  user_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  auth_identity text NOT NULL,
  identity_revision integer NOT NULL,
  method text NOT NULL CHECK (method IN ('INDIVIDUAL_IDENTITY','CORPORATE_AUTHORITY')),
  evidence_reference text NOT NULL,
  verified_by text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at timestamptz(3) NOT NULL,
  CHECK (user_id <> verified_by)
);
CREATE INDEX landlord_disclosure_identity_lookup ON landlord_disclosure_identities(landlord_id,user_id,identity_revision);

CREATE TABLE landlord_attribution_approvals (
  review_id text PRIMARY KEY REFERENCES rent_attribution_reviews(id) ON DELETE RESTRICT,
  approved_by text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  evidence_provenance text NOT NULL,
  justification text NOT NULL,
  recorded_at timestamptz(3) NOT NULL
);
CREATE FUNCTION validate_landlord_attribution_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM rent_attribution_reviews r WHERE r.id=NEW.review_id AND r.actor_id<>NEW.approved_by
      AND r.decision='VERIFIED' AND r.recorded_at<=NEW.recorded_at
  ) THEN
    RAISE EXCEPTION 'Attribution approval requires a separate administrator and a verified review';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_landlord_attribution_approval BEFORE INSERT ON landlord_attribution_approvals
FOR EACH ROW EXECUTE FUNCTION validate_landlord_attribution_approval();

CREATE FUNCTION bump_landlord_disclosure_revision() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.landlord_disclosure_revision SET revision=revision+1 WHERE id=1;
  RETURN NULL;
END;
$$;

DO $$
DECLARE tab text;
DECLARE api_role text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['landlord_disclosure_revision','landlord_disclosure_identities','landlord_attribution_approvals']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',tab);
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')
    LOOP
      EXECUTE format('REVOKE ALL ON %I FROM %I',tab,api_role);
    END LOOP;
  END LOOP;
  FOREACH tab IN ARRAY ARRAY['landlord_disclosure_identities','landlord_attribution_approvals']
  LOOP
    EXECUTE format('CREATE TRIGGER immutable_disclosure BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION financial_immutable()',tab);
  END LOOP;
  FOREACH tab IN ARRAY ARRAY['ownership_shares','landlords','roles','user_roles',
    'landlord_financial_grants','landlord_financial_grant_events','landlord_disclosure_identities',
    'landlord_attribution_approvals','rent_attribution_reviews','unit_attribution_changes','rent_charges',
    'rent_attribution_snapshots','properties','units','buildings','leases']
  LOOP
    EXECUTE format('CREATE TRIGGER guard_landlord_disclosure BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION bump_landlord_disclosure_revision()',tab);
  END LOOP;
END;
$$;

CREATE TRIGGER guard_landlord_user_identity BEFORE UPDATE OF status,supabase_id OR DELETE ON users
FOR EACH STATEMENT EXECUTE FUNCTION bump_landlord_disclosure_revision();
