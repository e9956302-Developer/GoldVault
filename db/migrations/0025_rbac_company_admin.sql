-- GoldVault — RBAC completion + Company Admin foundation (admin batch SB3).
-- Adds the per-user tier of the 3-tier RBAC pipeline (adoption list A2):
-- role default rights -> company role rights -> PER-USER overrides, where an
-- override can grant OR revoke a right. Also adds branch assignments for
-- employees (an employee may work at several branches; employees.branch_id
-- remains the home branch) and the branch active flag (adoption A5 toggle).
-- Migration 0024 is reserved for the subscriptions batch and is NOT created
-- here.

CREATE TABLE employee_rights (
    employee_id uuid NOT NULL REFERENCES employees(id),
    right_key   text NOT NULL,                          -- e.g. 'gold_cash.use'
    effect      text NOT NULL CHECK (effect IN ('grant', 'revoke')),
    granted_by  uuid REFERENCES employees(id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, right_key)
);
-- No company_id column: tenancy is derived through the employee row, and the
-- RLS policy below enforces it.
ALTER TABLE employee_rights ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employee_rights USING (
    EXISTS (SELECT 1 FROM employees e
             WHERE e.id = employee_id
               AND e.company_id = current_setting('app.company_id', true)::uuid)
);

CREATE TABLE employee_branches (
    employee_id uuid NOT NULL REFERENCES employees(id),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    is_primary  boolean NOT NULL DEFAULT false,
    PRIMARY KEY (employee_id, branch_id)
);
ALTER TABLE employee_branches ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON employee_branches USING (
    EXISTS (SELECT 1 FROM employees e
             WHERE e.id = employee_id
               AND e.company_id = current_setting('app.company_id', true)::uuid)
);

-- Branch active/inactive toggle (adoption A5). Distinct from soft delete:
-- an inactive branch keeps all its data and can be switched back on.
ALTER TABLE branches ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
