-- Product category code (owner plan 15 Dec 2026: suggested code field;
-- Add Standard Categories skips existing names/codes). Categories stay
-- a company-wide master; per-branch standard-set idempotency is
-- enforced server-side (branch validated + advisory lock + skip
-- existing), so no branch column and no duplicate sets per branch.
-- Idempotent: safe to re-run.
ALTER TABLE product_categories ADD COLUMN IF NOT EXISTS code text;
CREATE UNIQUE INDEX IF NOT EXISTS product_categories_live_code
  ON product_categories (company_id, lower(code))
  WHERE deleted_at IS NULL AND code IS NOT NULL AND code <> '';
