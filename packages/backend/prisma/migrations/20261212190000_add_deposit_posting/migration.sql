ALTER TABLE deposit_deduction_cases ADD COLUMN approval_snapshot JSONB;
CREATE TABLE deposit_positions (
  case_id TEXT PRIMARY KEY REFERENCES deposit_deduction_cases(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  lease_key TEXT NOT NULL UNIQUE REFERENCES leases(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  source_key TEXT NOT NULL UNIQUE,
  opening_minor INTEGER NOT NULL CHECK (opening_minor > 0),
  evidence TEXT NOT NULL,
  prepared_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE deposit_movements (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES deposit_positions(case_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('OPENING', 'POST', 'REVERSE_PROPOSAL', 'REVERSE')),
  amount_minor INTEGER NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  reference TEXT NOT NULL,
  effective_date DATE NOT NULL,
  recorded_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (case_id, kind),
  CHECK ((kind = 'OPENING' AND amount_minor > 0)
      OR (kind = 'POST' AND amount_minor < 0)
      OR (kind = 'REVERSE_PROPOSAL' AND amount_minor = 0)
      OR (kind = 'REVERSE' AND amount_minor > 0))
);
CREATE FUNCTION reject_deposit_accounting_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Deposit accounting records are append-only';
END;
$$;
CREATE TRIGGER deposit_positions_immutable BEFORE UPDATE OR DELETE ON deposit_positions
FOR EACH ROW EXECUTE FUNCTION reject_deposit_accounting_mutation();
CREATE TRIGGER deposit_movements_immutable BEFORE UPDATE OR DELETE ON deposit_movements
FOR EACH ROW EXECUTE FUNCTION reject_deposit_accounting_mutation();
CREATE FUNCTION preserve_deposit_approval_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.approval_snapshot IS NOT NULL AND NEW.approval_snapshot IS DISTINCT FROM OLD.approval_snapshot THEN
    RAISE EXCEPTION 'Deposit approval snapshot is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER deposit_approval_immutable BEFORE UPDATE ON deposit_deduction_cases
FOR EACH ROW EXECUTE FUNCTION preserve_deposit_approval_snapshot();

ALTER TABLE deposit_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE deposit_movements ENABLE ROW LEVEL SECURITY;
