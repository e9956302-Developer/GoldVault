-- Light / Dark modes (owner, 16 Dec 2026): per-account mode choice.
-- Light is the current design (default); Dark is the login-page
-- vault-navy + gold scheme. Saved on the employee so the choice
-- follows the account to every device; the web also caches it in
-- localStorage for the login screen / first paint.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS ui_mode text NOT NULL DEFAULT 'light';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_ui_mode_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_ui_mode_check
      CHECK (ui_mode IN ('light', 'dark'));
  END IF;
END $$;
