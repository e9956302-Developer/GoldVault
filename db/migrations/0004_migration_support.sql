-- GoldVault — Phase 1 batch 5 support: migration traceability (spec section 15 rule 7)

-- Legacy references keep every migrated master traceable to its desktop row.
ALTER TABLE parties  ADD COLUMN IF NOT EXISTS legacy_ref text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS legacy_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS parties_company_legacy_ref  ON parties  (company_id, legacy_ref) WHERE legacy_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS products_company_legacy_ref ON products (company_id, legacy_ref) WHERE legacy_ref IS NOT NULL;

-- Desktop product calculation attributes (kept for the Phase 2 parity suite).
ALTER TABLE products ADD COLUMN IF NOT EXISTS waste numeric(16,4);
ALTER TABLE products ADD COLUMN IF NOT EXISTS impurity numeric(16,4);
ALTER TABLE products ADD COLUMN IF NOT EXISTS div_factor numeric(16,4);
ALTER TABLE products ADD COLUMN IF NOT EXISTS mul_factor numeric(16,4);
ALTER TABLE products ADD COLUMN IF NOT EXISTS per_gram_lab numeric(18,2);
ALTER TABLE products ADD COLUMN IF NOT EXISTS labour_jeweller numeric(18,2);

-- Unfulfilled desktop Jewellery Orders land here as reference documents
-- (Gate 0 decision: their balance effect is already inside the opening
-- balances, so they are NEVER re-posted). Phase 2 promotes them into the
-- order module; the full desktop row is kept as JSONB so nothing is lost.
CREATE TABLE IF NOT EXISTS migration_open_orders (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id),
    legacy_order_no  int NOT NULL,
    legacy_customer_id int NOT NULL,
    order_date       date,
    remaining_amount numeric(18,2),
    payload          jsonb NOT NULL,
    imported_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (company_id, legacy_order_no)
);
ALTER TABLE migration_open_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON migration_open_orders USING (company_id = current_setting('app.company_id', true)::uuid);
