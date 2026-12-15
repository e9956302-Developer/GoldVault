-- Self-service authenticator reset (owner plan 15 Dec 2026): the new
-- secret is held pending (10-minute expiry, max 5 confirm attempts)
-- after current-password + current-TOTP verification, and only replaces
-- totp_secret when the user proves possession with a valid code from
-- the new authenticator. Until then the old authenticator and its
-- recovery codes keep working; cancelling/expiry leaves them intact.
-- Idempotent: safe to re-run.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pending_totp_secret text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pending_totp_expires_at timestamptz;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pending_totp_attempts integer NOT NULL DEFAULT 0;
