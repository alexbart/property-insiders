ALTER TABLE pi_auth.credentials ADD COLUMN must_rotate boolean NOT NULL DEFAULT false;

-- Membership is explicit. A matching email alone cannot enroll a new profile.
CREATE TABLE pi_auth.enrollments (
  user_id text PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  token_hash text UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  purpose text CHECK (purpose IN ('activate', 'reset')),
  expires_at timestamptz,
  CHECK (num_nonnulls(token_hash,purpose,expires_at) IN (0,3))
);
REVOKE ALL ON pi_auth.enrollments FROM PUBLIC;

CREATE OR REPLACE FUNCTION pi_auth.invalidate_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email OR NEW.supabase_id IS DISTINCT FROM OLD.supabase_id THEN
    DELETE FROM pi_auth.enrollments WHERE user_id = OLD.id;
    DELETE FROM pi_auth.credentials WHERE user_id = OLD.id;
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE pi_auth.enrollments SET token_hash=NULL, purpose=NULL, expires_at=NULL WHERE user_id=OLD.id;
    DELETE FROM pi_auth.sessions WHERE user_id = OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION pi_auth.expire_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE pi_auth.enrollments SET token_hash=NULL,purpose=NULL,expires_at=NULL
    WHERE user_id=NEW.user_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION pi_auth.expire_link() FROM PUBLIC;
CREATE TRIGGER pi_auth_expire_link AFTER INSERT OR UPDATE OF password_hash ON pi_auth.credentials
FOR EACH ROW EXECUTE FUNCTION pi_auth.expire_link();
