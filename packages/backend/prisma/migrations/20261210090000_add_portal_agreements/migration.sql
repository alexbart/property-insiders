CREATE TABLE agreement_versions (
    id text PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('TENANT', 'LANDLORD')),
    title text NOT NULL,
    version text NOT NULL,
    approval_reference text NOT NULL,
    sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    pdf bytea NOT NULL CHECK (octet_length(pdf) BETWEEN 5 AND 2097152),
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    scan_reference text,
    withdrawn_at timestamptz,
    UNIQUE (kind, version),
    CHECK ((published_at IS NULL) = (scan_reference IS NULL)),
    CHECK (withdrawn_at IS NULL OR published_at IS NOT NULL)
);
CREATE TABLE agreement_assignments (
    id text PRIMARY KEY,
    version_id text NOT NULL REFERENCES agreement_versions(id),
    lease_id text REFERENCES leases(id),
    ownership_id text REFERENCES ownership_shares(id),
    contract_reference text,
    user_id text NOT NULL REFERENCES users(id),
    binding_revision integer NOT NULL,
    identity_id text NOT NULL,
    effective_on date NOT NULL,
    superseded_at timestamptz,
    CHECK ((lease_id IS NOT NULL AND ownership_id IS NULL AND contract_reference IS NULL)
        OR (lease_id IS NULL AND ownership_id IS NOT NULL AND contract_reference IS NOT NULL))
);
CREATE UNIQUE INDEX agreement_active_lease ON agreement_assignments(lease_id)
    WHERE superseded_at IS NULL AND lease_id IS NOT NULL;
CREATE UNIQUE INDEX agreement_active_ownership ON agreement_assignments(ownership_id, contract_reference)
    WHERE superseded_at IS NULL AND ownership_id IS NOT NULL;
CREATE INDEX agreement_assignments_user ON agreement_assignments(user_id) WHERE superseded_at IS NULL;
CREATE TABLE agreement_acknowledgements (
    assignment_id text PRIMARY KEY REFERENCES agreement_assignments(id),
    user_id text NOT NULL REFERENCES users(id),
    version_id text NOT NULL REFERENCES agreement_versions(id),
    sha256 text NOT NULL,
    acknowledged_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE agreement_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agreement_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE agreement_acknowledgements ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.protect_portal_agreement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR TG_TABLE_NAME = 'agreement_acknowledgements' THEN
        RAISE EXCEPTION 'Agreement evidence is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_TABLE_NAME = 'agreement_versions' THEN
      IF (to_jsonb(NEW) - 'withdrawn_at' - 'published_at' - 'scan_reference' = to_jsonb(OLD) - 'withdrawn_at' - 'published_at' - 'scan_reference') AND
       ((OLD.published_at IS NULL AND NEW.published_at IS NOT NULL AND NEW.withdrawn_at IS NULL)
        OR (OLD.published_at IS NOT NULL AND OLD.published_at = NEW.published_at AND OLD.scan_reference = NEW.scan_reference
            AND OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL)) THEN
        RETURN NEW;
      END IF;
    ELSIF TG_TABLE_NAME = 'agreement_assignments' THEN
      IF (to_jsonb(NEW) - 'superseded_at' = to_jsonb(OLD) - 'superseded_at') AND
       OLD.superseded_at IS NULL AND NEW.superseded_at IS NOT NULL THEN
        RETURN NEW;
      END IF;
    END IF;
    RAISE EXCEPTION 'Agreement evidence is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER protect_agreement_versions BEFORE UPDATE OR DELETE ON agreement_versions
    FOR EACH ROW EXECUTE FUNCTION public.protect_portal_agreement();
CREATE TRIGGER protect_agreement_assignments BEFORE UPDATE OR DELETE ON agreement_assignments
    FOR EACH ROW EXECUTE FUNCTION public.protect_portal_agreement();
CREATE TRIGGER protect_agreement_acknowledgements BEFORE UPDATE OR DELETE ON agreement_acknowledgements
    FOR EACH ROW EXECUTE FUNCTION public.protect_portal_agreement();
