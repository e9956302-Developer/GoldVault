-- GoldVault migration 0030 — counter session verification (adoption list:
-- sessions move open -> pending-verification -> verified, with manager
-- verify). Closing a session no longer ends it: once closed it sits in
-- pending verification until a holder of the counters.verify right verifies
-- it, or rejects the close (which re-opens the session for a recount).
-- Session state is DERIVED from these columns, never stored:
--   closed_at IS NULL                  -> open
--   closed_at set, verified_at IS NULL -> pending_verification
--   verified_at set                    -> verified (final)

ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES employees(id);
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE counter_sessions ADD COLUMN IF NOT EXISTS verify_note text;
