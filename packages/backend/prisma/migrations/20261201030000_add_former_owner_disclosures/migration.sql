CREATE TABLE former_owner_disclosure_policies (
 version text PRIMARY KEY, delivered_days integer NOT NULL, draft_days integer NOT NULL,
 evidence_years integer NOT NULL, audit_years integer NOT NULL, deletion_approved boolean NOT NULL DEFAULT false
);
INSERT INTO former_owner_disclosure_policies VALUES ('M005-S4-PROVISIONAL-V1',90,30,2,7,false);
CREATE TABLE former_owner_disclosures (
 id text PRIMARY KEY, preparer_id text NOT NULL, policy_version text NOT NULL REFERENCES former_owner_disclosure_policies(version) ON DELETE RESTRICT,
 request jsonb NOT NULL, created_at timestamptz(3) NOT NULL
);
CREATE TABLE former_owner_artifacts (
 case_id text PRIMARY KEY REFERENCES former_owner_disclosures(id) ON DELETE RESTRICT,
 sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'), scope_hash text NOT NULL,
 encrypted bytea NOT NULL CHECK (octet_length(encrypted)<=16384), nonce bytea NOT NULL CHECK(octet_length(nonce)=12),
 tag bytea NOT NULL CHECK(octet_length(tag)=16), generated_at timestamptz(3) NOT NULL,
 mime_type text NOT NULL CHECK(mime_type='text/csv')
);
CREATE TABLE former_owner_events (
 id text PRIMARY KEY, sequence bigserial NOT NULL UNIQUE, case_id text NOT NULL REFERENCES former_owner_disclosures(id) ON DELETE RESTRICT,
 actor_id text NOT NULL, kind text NOT NULL, recorded_at timestamptz(3) NOT NULL, details jsonb NOT NULL
);
CREATE INDEX former_owner_events_case_id_sequence_idx ON former_owner_events(case_id,sequence);
DO $$
DECLARE t text;
DECLARE r text;
BEGIN
 FOREACH t IN ARRAY ARRAY['former_owner_disclosure_policies','former_owner_disclosures','former_owner_artifacts','former_owner_events']
 LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON %I FROM PUBLIC',t);
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
   EXECUTE format('REVOKE ALL ON %I FROM %I',t,r);
  END LOOP;
  EXECUTE format('CREATE TRIGGER immutable_disclosure BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION financial_immutable()',t);
 END LOOP;
END;
$$;
