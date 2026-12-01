-- GoldVault — Phase 2 batch 2.4: Jewellery Order + Jewellery Receive documents
-- (spec sections 4, 5A; JO chain distinct by design = decision 8; settlement in
--  header = decision 12; no conversion columns = decision 21)
CREATE TABLE jewellery_order_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    total_bill         numeric(18,2) NOT NULL DEFAULT 0,
    other_amount       numeric(18,2) NOT NULL DEFAULT 0,
    discount_percent   numeric(8,3) NOT NULL DEFAULT 0,
    discount_amount    numeric(18,2) NOT NULL DEFAULT 0,
    payable_amount     numeric(18,2) NOT NULL DEFAULT 0,
    receive_amount     numeric(18,2) NOT NULL DEFAULT 0,
    remaining_amount   numeric(18,2) NOT NULL DEFAULT 0,
    comments           text,
    counter_session_id uuid REFERENCES counter_sessions(id),
    posted_amount_delta numeric(18,2),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES jewellery_order_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE jewellery_order_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id      uuid NOT NULL REFERENCES jewellery_order_documents(id),
    product_id       uuid NOT NULL REFERENCES products(id),
    item_weight      numeric(16,3) NOT NULL,
    polish_rate      numeric(16,4) NOT NULL DEFAULT 0,   -- desktop: product Waste value
    polish           numeric(16,4) NOT NULL DEFAULT 0,
    total_weight     numeric(16,4) NOT NULL DEFAULT 0,
    gold_rate        numeric(18,2) NOT NULL DEFAULT 0,
    gold_price       numeric(18,2) NOT NULL DEFAULT 0,
    no_of_pieces     numeric(16,3) NOT NULL DEFAULT 0,
    labour_rate      numeric(16,4) NOT NULL DEFAULT 0,   -- desktop: product "Impurity" value
    labour           numeric(18,2) NOT NULL DEFAULT 0,
    total_amount     numeric(18,2) NOT NULL DEFAULT 0,
    description      text,
    posted_stock_qty_delta    numeric(16,3),
    posted_stock_weight_delta numeric(16,3)
);
CREATE INDEX jewellery_order_lines_doc_idx ON jewellery_order_lines (document_id);
ALTER TABLE jewellery_order_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON jewellery_order_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE jewellery_order_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON jewellery_order_lines USING (
  EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));

CREATE TABLE jewellery_receive_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    sale_return        boolean NOT NULL DEFAULT false,  -- desktop flag; no posting effect (Phase 0 forensics)
    order_ref          text,                            -- informational only: desktop has NO Order->Receive document link
    paid_gold          numeric(16,3) NOT NULL DEFAULT 0,
    paid_amount        numeric(18,2) NOT NULL DEFAULT 0,  -- recorded/printed; does not post (desktop parity)
    paid_labour        numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    narration          text,
    posted_gold_delta   numeric(16,3),
    posted_amount_delta numeric(18,2),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES jewellery_receive_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE jewellery_receive_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id      uuid NOT NULL REFERENCES jewellery_receive_documents(id),
    product_id       uuid NOT NULL REFERENCES products(id),
    cast_weight      numeric(16,3) NOT NULL,
    no_of_pieces     numeric(16,3) NOT NULL DEFAULT 0,
    mul_factor       numeric(16,4) NOT NULL DEFAULT 0,
    div_factor       numeric(16,4) NOT NULL DEFAULT 0,
    labour_amount    numeric(18,2) NOT NULL DEFAULT 0,   -- input; feeds the NetWt gold term, never posts directly
    gold_rate        numeric(18,2) NOT NULL DEFAULT 0,
    net_weight       numeric(16,4) NOT NULL DEFAULT 0,
    description      text,
    posted_stock_qty_delta    numeric(16,3),
    posted_stock_weight_delta numeric(16,3)
);
CREATE INDEX jewellery_receive_lines_doc_idx ON jewellery_receive_lines (document_id);
ALTER TABLE jewellery_receive_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON jewellery_receive_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE jewellery_receive_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON jewellery_receive_lines USING (
  EXISTS (SELECT 1 FROM jewellery_receive_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
