-- Sidebar favourites (owner plan 15 Dec 2026): pages an account pins
-- under Dashboard, per employee, server-side so they follow the user
-- across devices. href is the side-menu page path (e.g. '/gold-cast');
-- grant filtering happens in the API on every read/pin, so a revoked
-- page disappears without deleting the row. Unpin is a soft delete
-- (platform rule); re-pinning restores the row at the end of the order.
-- company_id is denormalised from the employee for tenant RLS.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS employee_favourites (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies(id),
    employee_id uuid NOT NULL REFERENCES employees(id),
    href        text NOT NULL,
    sort_order  integer NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    deleted_at  timestamptz,
    deleted_by  uuid,
    delete_reason text
);

-- One live row per employee + page; soft-deleted rows stay as history
-- and are restored (not duplicated) on re-pin by the API.
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_favourites_live
    ON employee_favourites (employee_id, href)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_employee_favourites_employee_order
    ON employee_favourites (employee_id, sort_order)
    WHERE deleted_at IS NULL;

ALTER TABLE employee_favourites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON employee_favourites;
CREATE POLICY tenant_isolation ON employee_favourites USING (
    company_id = NULLIF(current_setting('app.company_id', true), '')::uuid
);
