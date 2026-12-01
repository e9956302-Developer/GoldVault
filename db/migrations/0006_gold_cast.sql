-- GoldVault — Phase 2 batch 2.2: Gold Cast documents (spec sections 4, 5A;
-- settlement in header = decision 12; no per-line conversion = decision 21)
CREATE TABLE gold_cast_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',   -- draft | posted
    -- Settlement lives in the HEADER (decision 12). Desktop parity note:
    -- receive_amount is recorded and printed but, exactly as in the desktop
    -- trigger, it does NOT move the party balance (see CORE_ENGINE_NOTES).
    receive_gold       numeric(16,3) NOT NULL DEFAULT 0,
    receive_amount     numeric(18,2) NOT NULL DEFAULT 0,
    receive_labour     numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    narration          text,
    posted_gold_delta   numeric(16,3),
    posted_amount_delta numeric(18,2),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES gold_cast_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE gold_cast_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id      uuid NOT NULL REFERENCES gold_cast_documents(id),
    product_id       uuid NOT NULL REFERENCES products(id),
    cast_weight      numeric(16,3) NOT NULL,
    waste_per_ten    numeric(16,4) NOT NULL DEFAULT 0,
    waste            numeric(16,4) NOT NULL DEFAULT 0,
    tot_weight       numeric(16,4) NOT NULL DEFAULT 0,
    purity_factor    numeric(16,4) NOT NULL DEFAULT 0,   -- out of 96 (desktop product "Impurity" value, used as the multiplier)
    impurity_weight  numeric(16,4) NOT NULL DEFAULT 0,
    net_weight       numeric(16,4) NOT NULL DEFAULT 0,
    labour_per_gram  numeric(18,2) NOT NULL DEFAULT 0,
    labour_total     numeric(18,2) NOT NULL DEFAULT 0,
    gold_rate        numeric(18,2) NOT NULL DEFAULT 0,
    description      text,
    posted_stock_delta numeric(16,3)                  -- weight effect applied at posting (negative = out)
);
CREATE INDEX gold_cast_lines_doc_idx ON gold_cast_lines (document_id);
ALTER TABLE gold_cast_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gold_cast_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE gold_cast_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gold_cast_lines USING (
  EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
