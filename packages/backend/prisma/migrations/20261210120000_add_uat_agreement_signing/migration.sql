CREATE TABLE agreement_signing_requests (
    id text PRIMARY KEY,
    assignment_id text NOT NULL REFERENCES agreement_assignments(id),
    version_id text NOT NULL REFERENCES agreement_versions(id),
    document_hash text NOT NULL CHECK (document_hash ~ '^[a-f0-9]{64}$'),
    document_pdf bytea NOT NULL CHECK (octet_length(document_pdf) BETWEEN 5 AND 2500000),
    agency_user_id text NOT NULL REFERENCES users(id),
    agency_identity_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    released_at timestamptz,
    completed_at timestamptz,
    completed_pdf bytea,
    completed_hash text CHECK (completed_hash ~ '^[a-f0-9]{64}$'),
    UNIQUE (assignment_id, version_id),
    CHECK ((completed_at IS NULL AND completed_pdf IS NULL AND completed_hash IS NULL)
        OR (released_at IS NOT NULL AND completed_at IS NOT NULL AND completed_pdf IS NOT NULL AND completed_hash IS NOT NULL))
);

CREATE TABLE agreement_signing_marks (
    request_id text NOT NULL REFERENCES agreement_signing_requests(id),
    signer_role text NOT NULL CHECK (signer_role IN ('COUNTERPARTY', 'AGENCY')),
    user_id text NOT NULL REFERENCES users(id),
    document_hash text NOT NULL CHECK (document_hash ~ '^[a-f0-9]{64}$'),
    strokes jsonb,
    signature_png bytea,
    stamp_png bytea,
    signed_at timestamptz NOT NULL,
    PRIMARY KEY (request_id, signer_role),
    UNIQUE (request_id, user_id),
    CHECK ((strokes IS NULL) <> (signature_png IS NULL)),
    CHECK (signer_role = 'AGENCY' OR (signature_png IS NULL AND stamp_png IS NULL))
);

CREATE TABLE agreement_agency_assets (
    user_id text NOT NULL REFERENCES users(id),
    identity_id text NOT NULL,
    asset_type text NOT NULL CHECK (asset_type IN ('STAMP', 'SIGNATURE')),
    png bytea NOT NULL CHECK (octet_length(png) BETWEEN 24 AND 200000),
    PRIMARY KEY (user_id, identity_id, asset_type)
);

ALTER TABLE agreement_signing_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE agreement_signing_marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE agreement_agency_assets ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.protect_agreement_signing_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.completed_at IS NULL
        AND (to_jsonb(OLD) - 'released_at' - 'completed_at' - 'completed_pdf' - 'completed_hash')
            = (to_jsonb(NEW) - 'released_at' - 'completed_at' - 'completed_pdf' - 'completed_hash')
        AND ((OLD.released_at IS NULL AND NEW.released_at IS NOT NULL AND NEW.completed_at IS NULL)
          OR (OLD.released_at IS NOT NULL AND OLD.released_at = NEW.released_at AND NEW.completed_at IS NOT NULL)) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Signing requests are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER protect_agreement_signing_requests BEFORE UPDATE OR DELETE ON agreement_signing_requests
    FOR EACH ROW EXECUTE FUNCTION public.protect_agreement_signing_request();
CREATE TRIGGER protect_agreement_signing_marks BEFORE UPDATE OR DELETE ON agreement_signing_marks
    FOR EACH ROW EXECUTE FUNCTION public.protect_portal_agreement();
