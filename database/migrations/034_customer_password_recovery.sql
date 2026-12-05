-- Add one-time recovery-code storage for customer password accounts.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS password_recovery_hash TEXT;

ALTER TABLE customers
  DROP CONSTRAINT IF EXISTS customers_recovery_requires_password;

ALTER TABLE customers
  ADD CONSTRAINT customers_recovery_requires_password
  CHECK (password_recovery_hash IS NULL OR (login_username IS NOT NULL AND password_hash IS NOT NULL));
