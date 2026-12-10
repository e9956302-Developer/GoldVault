-- GoldVault migration 0039 — in-app notification centre (Batch 0 foundation).
-- One row per notification per recipient (fan-out on write): per-user rows
-- make read state, unread counts and history exact. Soft deletion per the
-- platform-wide rule — a user clearing their list never destroys the record.
-- company_id/branch_id carry the context the notification is about (NULL =
-- platform scope, e.g. SaaS Admin items); recipient scoping is enforced
-- server-side on every read, RLS below is the second wall.

CREATE TABLE IF NOT EXISTS notifications (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_employee_id uuid NOT NULL REFERENCES employees(id),
    company_id            uuid REFERENCES companies(id),
    branch_id             uuid REFERENCES branches(id),
    type_key              text NOT NULL,
    title                 text NOT NULL,
    body                  text NOT NULL DEFAULT '',
    link_path             text,
    entity_table          text,
    entity_id             uuid,
    tone                  text NOT NULL DEFAULT 'info'
                          CHECK (tone IN ('info', 'attention', 'urgent')),
    dedupe_key            text,
    read_at               timestamptz,
    deleted_at            timestamptz,
    created_at            timestamptz NOT NULL DEFAULT now()
);

-- Latest-N / history for a user.
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
    ON notifications (recipient_employee_id, created_at DESC);
-- Unread badge count for a user.
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
    ON notifications (recipient_employee_id)
    WHERE read_at IS NULL AND deleted_at IS NULL;
-- Periodic-warning de-duplication: one row per recipient per dedupe key.
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_recipient_dedupe
    ON notifications (recipient_employee_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
-- Tenant isolation in the 0001/0025 style, with two safety differences:
-- platform-scope rows (company_id IS NULL) stay visible, and an unset
-- app.company_id yields NULL instead of a ''::uuid cast error.
DROP POLICY IF EXISTS tenant_isolation ON notifications;
CREATE POLICY tenant_isolation ON notifications USING (
    company_id IS NULL
    OR company_id = NULLIF(current_setting('app.company_id', true), '')::uuid
);
