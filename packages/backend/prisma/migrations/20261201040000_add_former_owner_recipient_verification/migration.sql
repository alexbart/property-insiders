CREATE TABLE former_owner_recipient_verifications (
 id text PRIMARY KEY,
 sequence bigserial NOT NULL UNIQUE,
 case_id text NOT NULL REFERENCES former_owner_disclosures(id) ON DELETE RESTRICT,
 landlord_id text NOT NULL REFERENCES landlords(id) ON DELETE RESTRICT,
 verifier_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 recipient_id text NOT NULL,
 person_reference text NOT NULL,
 relationship text NOT NULL CHECK(relationship IN ('FORMER_OWNER','CORPORATE_REPRESENTATIVE')),
 evidence_type text NOT NULL CHECK(evidence_type IN ('IDENTITY_DOCUMENT','CORPORATE_MANDATE')),
 evidence_reference text NOT NULL,
 authority_reference text,
 outcome text NOT NULL CHECK(outcome IN ('VERIFIED','REJECTED','REVOKED')),
 prior_id text UNIQUE REFERENCES former_owner_recipient_verifications(id) ON DELETE RESTRICT,
 recorded_at timestamptz(3) NOT NULL,
 expires_at timestamptz(3) NOT NULL,
 CHECK (outcome='REVOKED' OR expires_at>recorded_at),
 CHECK ((relationship='FORMER_OWNER' AND evidence_type='IDENTITY_DOCUMENT' AND authority_reference IS NULL)
     OR (relationship='CORPORATE_REPRESENTATIVE' AND evidence_type='CORPORATE_MANDATE' AND authority_reference IS NOT NULL))
);
CREATE INDEX former_owner_recipient_case_sequence_idx ON former_owner_recipient_verifications(case_id,sequence);
CREATE UNIQUE INDEX former_owner_recipient_one_initial ON former_owner_recipient_verifications(case_id) WHERE prior_id IS NULL;
ALTER TABLE former_owner_recipient_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON former_owner_recipient_verifications FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
  EXECUTE format('REVOKE ALL ON former_owner_recipient_verifications FROM %I',r);
 END LOOP;
END;
$$;
CREATE TRIGGER immutable_disclosure BEFORE UPDATE OR DELETE ON former_owner_recipient_verifications
 FOR EACH ROW EXECUTE FUNCTION financial_immutable();
