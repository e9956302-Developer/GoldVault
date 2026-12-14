-- Tenant-isolation sweep Lane E (11 Dec 2026): identity hardening.
-- 1) Stable platform-company marker. The platform company was resolved by
--    NAME ('GoldVault Platform') — a tenant company created with that name
--    could be picked instead, landing SaaS Admin accounts inside a tenant.
--    is_platform is the stable key; a partial unique index guarantees at
--    most one platform company. Backfill prefers the company that actually
--    hosts a live holder of the NULL-company 'SaaS Admin' role (oldest
--    first), falling back to the oldest company with the seeded name.
--    Idempotent: only marks when nothing is marked yet.
-- 2) Partial unique index on live login_email (case-insensitive): the
--    check-then-insert email guards in the API race; this makes duplicate
--    live login emails impossible at the database. Soft-deleted rows are
--    excluded so a deleted account's email can be reused (restoring a
--    deleted account whose email was reused will now be refused by the
--    index instead of creating an ambiguous login).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS is_platform boolean NOT NULL DEFAULT false;

UPDATE companies SET is_platform = true
 WHERE id = (
   SELECT c.id FROM companies c
    WHERE c.deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM employees e
          JOIN employee_roles er ON er.employee_id = e.id
          JOIN roles r ON r.id = er.role_id
         WHERE e.company_id = c.id AND e.deleted_at IS NULL
           AND r.company_id IS NULL AND r.name = 'SaaS Admin' AND r.deleted_at IS NULL
      )
    ORDER BY c.created_at, c.id
    LIMIT 1
 )
   AND NOT EXISTS (SELECT 1 FROM companies WHERE is_platform);

UPDATE companies SET is_platform = true
 WHERE id = (
   SELECT id FROM companies
    WHERE name = 'GoldVault Platform' AND deleted_at IS NULL
    ORDER BY created_at, id
    LIMIT 1
 )
   AND NOT EXISTS (SELECT 1 FROM companies WHERE is_platform);

CREATE UNIQUE INDEX IF NOT EXISTS companies_single_platform_unique
  ON companies (is_platform) WHERE is_platform;

CREATE UNIQUE INDEX IF NOT EXISTS employees_live_login_email_unique
  ON employees (lower(login_email))
  WHERE login_email IS NOT NULL AND deleted_at IS NULL;
