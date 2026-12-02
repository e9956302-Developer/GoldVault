-- GoldVault — Phase 3 batch 3.1: Old Gold Purchase (spec section 9.1)
ALTER TABLE products ADD COLUMN is_scrap boolean NOT NULL DEFAULT false;
ALTER TABLE companies ADD COLUMN cnic_threshold numeric(18,2) NOT NULL DEFAULT 100000;

CREATE TABLE old_gold_purchase_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    seller_name        text,   -- as captured on the document (walk-in snapshot)
    seller_cnic        text,
    seller_phone       text,
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    total_amount       numeric(18,2) NOT NULL DEFAULT 0,
    paid_amount        numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    narration          text,
    posted_amount_delta numeric(18,2),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES old_gold_purchase_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE old_gold_purchase_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id      uuid NOT NULL REFERENCES old_gold_purchase_documents(id),
    description      text,
    gross_weight     numeric(16,3) NOT NULL,
    purity           numeric(8,3) NOT NULL,             -- out of 96
    deduction_mode   text NOT NULL DEFAULT 'weight',    -- 'weight' | 'percent'
    deduction_value  numeric(16,3) NOT NULL DEFAULT 0,
    net_weight       numeric(16,4) NOT NULL DEFAULT 0,
    pure_weight      numeric(16,4) NOT NULL DEFAULT 0,
    gold_rate        numeric(18,2) NOT NULL DEFAULT 0,  -- per pure gram
    amount           numeric(18,2) NOT NULL DEFAULT 0,
    posted_stock_weight_delta numeric(16,3)
);
CREATE INDEX old_gold_purchase_lines_doc_idx ON old_gold_purchase_lines (document_id);
ALTER TABLE old_gold_purchase_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON old_gold_purchase_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE old_gold_purchase_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON old_gold_purchase_lines USING (
  EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
