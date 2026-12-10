-- GoldVault migration 0039 — in-app notification centre (Batch 0 foundation).
-- One row per notification per recipient (fan-out on write): per-user rows
-- make read state, unread counts and history exact. Soft deletion per the
-- platform-wide rule — a user clearing their list never destroys the record.
-- company_id/branch_id carry the context the notification is about (NULL =
-- platform scope, e.g. SaaS Admin items); recipient scoping is enforced
-- server-side on every read, RLS below is the second wall.
--
-- IN-PLACE TRANSFORM: migration 0024 already created `notifications` in the
-- legacy company-wide shape (company_id NOT NULL, employee_id, type, ...),
-- so on every real database the CREATE below is a no-op and the ALTER /
-- backfill / fan-out steps do the work. On a database without the table the
-- CREATE lands the new shape and every later step is a harmless no-op.
-- Legacy columns `type` and `employee_id` are kept (nullable) — never
-- dropped — so nothing that still reads them breaks.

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
                          CONSTRAINT notifications_tone_check
                          CHECK (tone IN ('info', 'attention', 'urgent')),
    dedupe_key            text,
    read_at               timestamptz,
    deleted_at            timestamptz,
    created_at            timestamptz NOT NULL DEFAULT now()
);

-- New-shape columns on the legacy table (no-ops on a fresh table).
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient_employee_id uuid REFERENCES employees(id);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS type_key text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link_path text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS tone text NOT NULL DEFAULT 'info';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Legacy body is nullable; new code always writes it. Normalise existing
-- NULLs and default future inserts, without forcing NOT NULL.
UPDATE notifications SET body = '' WHERE body IS NULL;
ALTER TABLE notifications ALTER COLUMN body SET DEFAULT '';

-- Platform-scope rows carry company_id NULL; the legacy column forbids it.
ALTER TABLE notifications ALTER COLUMN company_id DROP NOT NULL;

-- Legacy-column backfills, guarded: `type` / `employee_id` exist only on
-- the 0024 table, never on a fresh one. Legacy type keys are mapped to
-- their registry keys here; anything unmapped carries over unchanged.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'notifications' AND column_name = 'type') THEN
        EXECUTE $sql$
            UPDATE notifications
               SET type_key = CASE type
                       WHEN 'payment_verified'  THEN 'subscription_payment_verified'
                       WHEN 'payment_rejected'  THEN 'subscription_payment_rejected'
                       WHEN 'payment_reversed'  THEN 'subscription_payment_reversed'
                       WHEN 'subscription_grace' THEN 'subscription_grace_started'
                       ELSE type
                   END
             WHERE type_key IS NULL AND type IS NOT NULL
        $sql$;
        EXECUTE 'ALTER TABLE notifications ALTER COLUMN type DROP NOT NULL';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'notifications' AND column_name = 'employee_id') THEN
        EXECUTE $sql$
            UPDATE notifications
               SET recipient_employee_id = employee_id
             WHERE recipient_employee_id IS NULL AND employee_id IS NOT NULL
        $sql$;
    END IF;
END $$;

-- Same legacy-key mapping for any row whose type_key was somehow already
-- populated with a legacy key (idempotent; normally matches nothing).
UPDATE notifications
   SET type_key = CASE type_key
           WHEN 'payment_verified'  THEN 'subscription_payment_verified'
           WHEN 'payment_rejected'  THEN 'subscription_payment_rejected'
           WHEN 'payment_reversed'  THEN 'subscription_payment_reversed'
           WHEN 'subscription_grace' THEN 'subscription_grace_started'
           ELSE type_key
       END
 WHERE type_key IN ('payment_verified', 'payment_rejected',
                    'payment_reversed', 'subscription_grace');

-- Fan out legacy company-wide rows (no recipient) to one row per active
-- Owner-role employee of that company — the company_admins audience the
-- new writers use — preserving title/body/type/context/read state/dates.
-- Then remove the originals (and any recipient-less row with no company
-- or no active owner to receive it). After one run no NULL-recipient rows
-- remain, so re-running is a no-op.
INSERT INTO notifications
    (id, recipient_employee_id, company_id, branch_id, type_key, title, body,
     link_path, entity_table, entity_id, tone, dedupe_key,
     read_at, deleted_at, created_at)
SELECT gen_random_uuid(), owners.id, n.company_id, n.branch_id, n.type_key,
       n.title, COALESCE(n.body, ''), n.link_path, n.entity_table,
       n.entity_id, n.tone, n.dedupe_key, n.read_at, n.deleted_at,
       n.created_at
  FROM notifications n
  JOIN (SELECT DISTINCT e.id, e.company_id
          FROM employees e
          JOIN employee_roles er ON er.employee_id = e.id
          JOIN roles r ON r.id = er.role_id
                      AND r.company_id = e.company_id
                      AND r.name = 'Owner'
         WHERE e.is_active AND e.deleted_at IS NULL) owners
    ON owners.company_id = n.company_id
 WHERE n.recipient_employee_id IS NULL
   AND n.company_id IS NOT NULL;

DELETE FROM notifications WHERE recipient_employee_id IS NULL;

-- Tone CHECK on the legacy table (fresh table already has it inline under
-- the same name, so this is guarded by constraint name).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'notifications_tone_check'
                      AND conrelid = 'notifications'::regclass) THEN
        ALTER TABLE notifications
            ADD CONSTRAINT notifications_tone_check
            CHECK (tone IN ('info', 'attention', 'urgent'));
    END IF;
END $$;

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
