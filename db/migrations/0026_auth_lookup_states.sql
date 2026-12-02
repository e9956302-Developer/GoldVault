-- GoldVault migration 0026 — truthful sign-in errors for deleted / inactive
-- accounts (owner report, 2 Dec 2026: a deleted login showed the generic
-- "Invalid email or password", which reads as a wrong password).
-- auth_find_employee now returns the account state as well, and prefers a
-- LIVE row over a deleted one when an email somehow exists twice, so the
-- login service can answer precisely: deleted -> "account deleted",
-- inactive -> "account deactivated", otherwise the generic credential
-- error (kept generic for unknown emails and wrong passwords alike).
-- The RETURNS TABLE shape changes, so the old function is dropped first.

DROP FUNCTION IF EXISTS auth_find_employee(text);

CREATE OR REPLACE FUNCTION auth_find_employee(p_email text)
RETURNS TABLE (id uuid, company_id uuid, branch_id uuid, full_name text,
               password_hash text, totp_secret text, is_active boolean,
               deleted_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, e.company_id, e.branch_id, e.full_name, e.password_hash, e.totp_secret, e.is_active, e.deleted_at
    FROM employees e
   WHERE lower(e.login_email) = lower(p_email)
   ORDER BY (e.deleted_at IS NULL) DESC, e.created_at DESC
   LIMIT 1
$$;
