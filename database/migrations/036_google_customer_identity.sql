-- Google OIDC identity for customer accounts. Existing account IDs and orders remain unchanged.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS google_sub TEXT,
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS profile_image_url TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS customers_google_sub_unique
  ON customers (google_sub)
  WHERE google_sub IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS customers_email_unique
  ON customers (LOWER(email))
  WHERE email IS NOT NULL;

ALTER TABLE customers
  DROP CONSTRAINT IF EXISTS customers_auth_identity_required;

ALTER TABLE customers
  ADD CONSTRAINT customers_auth_identity_required
  CHECK (
    telegram_user_id IS NOT NULL
    OR (login_username IS NOT NULL AND password_hash IS NOT NULL)
    OR google_sub IS NOT NULL
  );
