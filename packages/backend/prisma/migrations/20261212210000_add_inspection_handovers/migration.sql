CREATE TABLE inspection_handover_versions (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL REFERENCES leases(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('MOVE_IN', 'MOVE_OUT')),
  version INTEGER NOT NULL CHECK (version > 0),
  tenant_id TEXT NOT NULL,
  tenant_user_id TEXT NOT NULL,
  tenant_identity TEXT NOT NULL,
  binding_revision INTEGER NOT NULL,
  prepared_by TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (lease_id, kind, version)
);
CREATE INDEX inspection_handover_versions_tenant_user_id_created_at_id_idx
  ON inspection_handover_versions (tenant_user_id, created_at, id);
CREATE TABLE inspection_handover_events (
  version_id TEXT NOT NULL REFERENCES inspection_handover_versions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('VERIFY_FUNDS', 'ISSUE', 'ACKNOWLEDGE', 'SIGN_TENANT', 'SIGN_AGENCY')),
  actor_id TEXT NOT NULL,
  actor_identity TEXT NOT NULL,
  details JSONB NOT NULL,
  document_hash TEXT,
  pdf BYTEA,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (version_id, action),
  CHECK ((pdf IS NOT NULL) = (action IN ('ISSUE', 'SIGN_AGENCY'))),
  CHECK ((document_hash IS NOT NULL) = (action IN ('ISSUE', 'ACKNOWLEDGE', 'SIGN_TENANT', 'SIGN_AGENCY')))
);
CREATE FUNCTION reject_inspection_handover_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Inspection handover history is append-only';
END;
$$;
CREATE TRIGGER inspection_handover_versions_immutable BEFORE UPDATE OR DELETE ON inspection_handover_versions
FOR EACH ROW EXECUTE FUNCTION reject_inspection_handover_mutation();
CREATE TRIGGER inspection_handover_events_immutable BEFORE UPDATE OR DELETE ON inspection_handover_events
FOR EACH ROW EXECUTE FUNCTION reject_inspection_handover_mutation();
ALTER TABLE inspection_handover_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_handover_events ENABLE ROW LEVEL SECURITY;
