-- GoldVault — DC.4 leftovers (document-completeness re-audit, 2026-12-03).
-- Two schema items that were deferred when their features shipped:
--
-- 1. Roles gain the standard soft-delete columns (build rule 9). Until now
--    roles were the one documented exception — the table had no soft-delete
--    columns, so an unassigned role was hard-deleted. With these columns the
--    Company Admin roles API moves to the standard delete-with-reason +
--    restore pattern, and the auth guard stops resolving rights through a
--    deleted role.
--
-- 2. Live login emails become unique at the database level. Company creation
--    and staff creation already reject a duplicate live email in the API;
--    this partial unique index is the backstop. It is created ONLY when no
--    duplicates exist — if a database already holds duplicate live emails,
--    the migration raises a notice and skips the index instead of failing,
--    so deploys never break on legacy data. Clear the duplicates (the API
--    names them on the next create attempt) and re-run to get the index.

ALTER TABLE roles ADD COLUMN IF NOT EXISTS deleted_at    timestamptz;
ALTER TABLE roles ADD COLUMN IF NOT EXISTS deleted_by    uuid;
ALTER TABLE roles ADD COLUMN IF NOT EXISTS delete_reason text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM employees
     WHERE deleted_at IS NULL
       AND login_email IS NOT NULL
     GROUP BY lower(login_email)
    HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE '0029: duplicate live login emails exist — employees_login_email_live_key NOT created. Resolve the duplicates and re-run this migration.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS employees_login_email_live_key
      ON employees (lower(login_email))
      WHERE deleted_at IS NULL AND login_email IS NOT NULL;
  END IF;
END $$;
