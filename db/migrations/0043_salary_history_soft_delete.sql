-- GoldVault — Salary Setup upgrade (owner plan 15 Dec 2026, flat salary):
-- salary entries gain full record management (edit / soft delete with
-- reason / restore). Deleted entries are excluded from current-salary
-- and payroll salary picks; history is never hard-deleted.
ALTER TABLE salary_history ADD COLUMN IF NOT EXISTS deleted_at    timestamptz;
ALTER TABLE salary_history ADD COLUMN IF NOT EXISTS deleted_by    uuid;
ALTER TABLE salary_history ADD COLUMN IF NOT EXISTS delete_reason text;
ALTER TABLE salary_history ADD COLUMN IF NOT EXISTS updated_at    timestamptz;
ALTER TABLE salary_history ADD COLUMN IF NOT EXISTS updated_by    uuid;
CREATE INDEX IF NOT EXISTS salary_history_emp_live_idx
  ON salary_history (employee_id, effective_from DESC) WHERE deleted_at IS NULL;
