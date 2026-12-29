ALTER TABLE pi_auth.sessions ADD COLUMN mfa_verified boolean NOT NULL DEFAULT false;
CREATE TABLE pi_auth.mfa_counters (
  user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  last_counter bigint NOT NULL
);
CREATE TABLE pi_auth.mail_queue (
  id uuid PRIMARY KEY,
  token_hash text UNIQUE NOT NULL,
  payload bytea NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON pi_auth.mfa_counters, pi_auth.mail_queue FROM PUBLIC;
