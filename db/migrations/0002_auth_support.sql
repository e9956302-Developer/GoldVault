-- GoldVault — Phase 1 batch 2 support (spec sections 11.2, 15, 16)

-- Devices are identified by a persistent per-browser token (the web client
-- generates it once and sends it on login). Browsers cannot provide a MAC
-- address; the token + admin-assigned label is the "which system" identity.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_token uuid;
CREATE UNIQUE INDEX IF NOT EXISTS devices_device_token_key ON devices (device_token) WHERE device_token IS NOT NULL;

-- Login happens BEFORE the tenant is known, so Row-Level Security cannot be
-- satisfied for the credential lookup itself. This SECURITY DEFINER function
-- is the single, narrow exception: given an email it returns that one
-- employee's credential row (or nothing). It exposes no other data and is
-- the only cross-tenant read the API performs at login.
CREATE OR REPLACE FUNCTION auth_find_employee(p_email text)
RETURNS TABLE (id uuid, company_id uuid, branch_id uuid, full_name text,
               password_hash text, totp_secret text, is_active boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, e.company_id, e.branch_id, e.full_name, e.password_hash, e.totp_secret, e.is_active
    FROM employees e
   WHERE lower(e.login_email) = lower(p_email) AND e.deleted_at IS NULL
$$;
