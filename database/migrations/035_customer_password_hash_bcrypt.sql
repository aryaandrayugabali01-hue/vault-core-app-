-- Use PostgreSQL pgcrypto bcrypt for new customer passwords and recovery codes.
-- The versioned migration is idempotent and preserves existing customer identities.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
