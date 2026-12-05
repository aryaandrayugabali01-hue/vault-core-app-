-- Customer accounts support password login and optional Telegram identity linking.
ALTER TABLE customers
  ALTER COLUMN telegram_user_id DROP NOT NULL;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS login_username TEXT,
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS auth_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS customers_login_username_unique
  ON customers (LOWER(login_username))
  WHERE login_username IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS customers_telegram_user_id_unique
  ON customers (telegram_user_id)
  WHERE telegram_user_id IS NOT NULL;

ALTER TABLE customers
  DROP CONSTRAINT IF EXISTS customers_auth_identity_required;

ALTER TABLE customers
  ADD CONSTRAINT customers_auth_identity_required
  CHECK (telegram_user_id IS NOT NULL OR (login_username IS NOT NULL AND password_hash IS NOT NULL));

ALTER TABLE customers
  DROP CONSTRAINT IF EXISTS customers_password_pair_required;

ALTER TABLE customers
  ADD CONSTRAINT customers_password_pair_required
  CHECK ((login_username IS NULL AND password_hash IS NULL) OR (login_username IS NOT NULL AND password_hash IS NOT NULL));
