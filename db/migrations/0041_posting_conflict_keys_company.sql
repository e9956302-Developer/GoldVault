-- Tenant-isolation sweep Lane D (11 Dec 2026): posting upsert conflict keys
-- include company_id. party_balances PK is (party_id) and branch_stock PK is
-- (branch_id, product_id); these unique indexes let ON CONFLICT target
-- (company_id, party_id) / (company_id, branch_id, product_id) so a foreign
-- id can never match (and mutate) another company's balance/stock row — the
-- insert instead fails on the primary key, inside the caller's transaction.
-- Idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS party_balances_company_party_unique
  ON party_balances (company_id, party_id);
CREATE UNIQUE INDEX IF NOT EXISTS branch_stock_company_branch_product_unique
  ON branch_stock (company_id, branch_id, product_id);
