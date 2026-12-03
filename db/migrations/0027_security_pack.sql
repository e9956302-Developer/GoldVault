-- GoldVault migration 0027 — SB5 security pack (adoption A10/A11).
-- (Renumbered from 0026: that number went to the auth-lookup state fix.)

-- Brute-force protection + login forensics state on the account itself.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS failed_login_count integer NOT NULL DEFAULT 0;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS last_login_at timestamptz;

-- Append-only login forensics (platform table: attempts are cross-tenant by
-- nature — the tenant is not known until credentials check out). Read access
-- is platform-only via the API; no tenant RLS applies.
CREATE TABLE IF NOT EXISTS login_logs (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    employee_id   uuid REFERENCES employees(id),
    email_attempted text NOT NULL,
    company_id    uuid,
    ip_address    inet,
    user_agent    text,
    success       boolean NOT NULL,
    reason        text,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_logs_created_idx ON login_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS login_logs_employee_idx ON login_logs (employee_id, created_at DESC);

-- TOTP recovery codes: 10 single-use codes per employee, stored bcrypt-hashed
-- like passwords. Regeneration deletes the unused ones.
CREATE TABLE IF NOT EXISTS totp_recovery_codes (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL REFERENCES employees(id),
    code_hash   text NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS totp_recovery_codes_employee_idx ON totp_recovery_codes (employee_id) WHERE used_at IS NULL;

-- Refresh-token rotation groundwork (SB5b): the session row carries the
-- current refresh token's hash, its expiry, and the rotation chain so a
-- replayed old token can be detected and every session revoked.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS refresh_token_hash text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS refresh_expires_at timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS rotated_from uuid REFERENCES sessions(id);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
