-- Keep credential material outside public, including the hosted Data API.
CREATE SCHEMA pi_auth;
REVOKE ALL ON SCHEMA pi_auth FROM PUBLIC;

CREATE TABLE pi_auth.credentials (
  user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE pi_auth.sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id text NOT NULL REFERENCES pi_auth.credentials(user_id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON pi_auth.sessions(user_id);
CREATE INDEX sessions_expiry ON pi_auth.sessions(expires_at);
CREATE TABLE pi_auth.login_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX login_limits_expiry ON pi_auth.login_limits(expires_at);
REVOKE ALL ON ALL TABLES IN SCHEMA pi_auth FROM PUBLIC;

-- Triggered even when a status or identity is changed outside the HTTP API.
CREATE FUNCTION pi_auth.invalidate_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email OR NEW.supabase_id IS DISTINCT FROM OLD.supabase_id THEN
    DELETE FROM pi_auth.credentials WHERE user_id = OLD.id;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    DELETE FROM pi_auth.sessions WHERE user_id = OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pi_auth.invalidate_identity() FROM PUBLIC;
CREATE TRIGGER pi_auth_identity_change AFTER UPDATE OF email, supabase_id, status
ON public.users FOR EACH ROW EXECUTE FUNCTION pi_auth.invalidate_identity();

CREATE FUNCTION pi_auth.invalidate_password() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  DELETE FROM pi_auth.sessions WHERE user_id = OLD.user_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pi_auth.invalidate_password() FROM PUBLIC;
CREATE TRIGGER pi_auth_password_change AFTER UPDATE OF password_hash
ON pi_auth.credentials FOR EACH ROW EXECUTE FUNCTION pi_auth.invalidate_password();
