-- GoldVault — branch gold rate register (REQ-136, spec decision 27):
-- an append-only, effective-dated gold rate history per branch. A branch's
-- current rate is its latest entry effective at or before now and carries
-- forward indefinitely until a newer entry replaces it. Entries are never
-- edited or deleted by any role (the audit-log rule); a wrong rate is
-- corrected by adding a new entry.

CREATE TABLE branch_gold_rates (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    branch_id    uuid NOT NULL REFERENCES branches(id),
    rate         numeric(18,2) NOT NULL CHECK (rate > 0),
    effective_at timestamptz NOT NULL DEFAULT now(),
    set_by       uuid REFERENCES employees(id),
    source       text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','form','seeded-from-document')),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX branch_gold_rates_branch_idx ON branch_gold_rates (branch_id, effective_at DESC, created_at DESC);
ALTER TABLE branch_gold_rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON branch_gold_rates USING (company_id = current_setting('app.company_id', true)::uuid);

-- Seed: for each branch, exactly one entry from its most recently created
-- rate-bearing document (any of the six families with a header gold rate),
-- effective at that document's creation time. No document is modified.
INSERT INTO branch_gold_rates (company_id, branch_id, rate, effective_at, set_by, source)
SELECT company_id, branch_id, gold_rate, created_at, NULL, 'seeded-from-document'
FROM (
  SELECT company_id, branch_id, gold_rate, created_at,
         ROW_NUMBER() OVER (PARTITION BY branch_id ORDER BY created_at DESC) AS rn
  FROM (
    SELECT company_id, branch_id, gold_rate, created_at FROM gold_cast_documents WHERE gold_rate > 0
    UNION ALL
    SELECT company_id, branch_id, gold_rate, created_at FROM gold_cast_jewellery_documents WHERE gold_rate > 0
    UNION ALL
    SELECT company_id, branch_id, gold_rate, created_at FROM jewellery_order_documents WHERE gold_rate > 0
    UNION ALL
    SELECT company_id, branch_id, gold_rate, created_at FROM jewellery_receive_documents WHERE gold_rate > 0
    UNION ALL
    SELECT company_id, branch_id, gold_rate, created_at FROM old_gold_purchase_documents WHERE gold_rate > 0
    UNION ALL
    SELECT company_id, branch_id, gold_rate, created_at FROM sales_documents WHERE gold_rate > 0
  ) docs
) latest
WHERE rn = 1;

-- Rights for EXISTING company role copies (platform templates are updated in
-- seed 0003 for future companies; Owner roles hold '*' and need nothing):
-- Manager copies gain gold_rate.set + gold_rate.view; Cashier and Technician
-- copies gain gold_rate.view (all branch staff can view the register).
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, 'gold_rate.set' FROM roles r WHERE r.company_id IS NOT NULL AND r.name = 'Manager' AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, 'gold_rate.view' FROM roles r WHERE r.company_id IS NOT NULL AND r.name IN ('Manager','Cashier','Technician') AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;
