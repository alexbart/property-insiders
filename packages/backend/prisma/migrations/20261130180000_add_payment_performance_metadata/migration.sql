CREATE TABLE payment_performance_policies (
  id UUID PRIMARY KEY, window_months INTEGER NOT NULL,
  late_threshold INTEGER NOT NULL, actor_id TEXT NOT NULL,
  effective_date DATE NOT NULL, recorded_at TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT payment_performance_policy_bounds CHECK (window_months BETWEEN 1 AND 24 AND late_threshold BETWEEN 1 AND window_months)
);
CREATE INDEX payment_performance_policies_effective_date_recorded_at_idx
  ON payment_performance_policies(effective_date, recorded_at);
CREATE TRIGGER payment_performance_policies_immutable BEFORE UPDATE OR DELETE
  ON payment_performance_policies FOR EACH ROW EXECUTE FUNCTION financial_immutable();

CREATE TABLE payment_performance_reviews (
  id UUID PRIMARY KEY, rent_charge_id TEXT NOT NULL REFERENCES rent_charges(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('UNDER_REVIEW', 'RESOLVED')),
  note TEXT NOT NULL CHECK (length(btrim(note)) BETWEEN 5 AND 500),
  actor_id TEXT NOT NULL, effective_date DATE NOT NULL, recorded_at TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX payment_performance_reviews_charge_cutoff_idx
  ON payment_performance_reviews(rent_charge_id, effective_date, recorded_at);
CREATE TRIGGER payment_performance_reviews_immutable BEFORE UPDATE OR DELETE
  ON payment_performance_reviews FOR EACH ROW EXECUTE FUNCTION financial_immutable();
