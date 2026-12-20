-- GoldVault — SaaS Admin Backup Status (options plan item 8, Phase C;
-- owner-approved 20 Dec 2026).
--
-- There is NO backup integration in the API today: no backup/WAL/PITR
-- code and no backup environment variables exist in the repo (the
-- spec section 15 nightly-backup + WAL-archiving regime is a hosting
-- obligation, REQ-107, not application code). This table therefore
-- records MANUAL check results entered by a SaaS Admin (e.g. after
-- looking at the hosting provider's backup console or running a test
-- restore). The Backup Status screen reports only what is recorded
-- here and shows an honest unknown/alert state when nothing is —
-- it never invents a successful backup.
--
-- Platform table (like companies/subscription_plans): no company_id,
-- no RLS; every route is requirePlatform in the service. Soft delete
-- with mandatory reason + restore, audited like every other record.

CREATE TABLE IF NOT EXISTS admin_backup_checks (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    checked_at    timestamptz NOT NULL,
    kind          text NOT NULL CHECK (kind IN ('backup', 'wal', 'restore_test')),
    status        text NOT NULL CHECK (status IN ('ok', 'failed', 'unknown')),
    size_bytes    bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
    note          text,
    recorded_by   uuid REFERENCES employees(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    deleted_at    timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX IF NOT EXISTS admin_backup_checks_kind_checked
  ON admin_backup_checks (kind, checked_at DESC) WHERE deleted_at IS NULL;
