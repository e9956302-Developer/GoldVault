-- GoldVault — Phase 3 batch 3.2: tagged stock items + Ready-made Sales (spec section 9.2)
ALTER TABLE companies ADD COLUMN sales_discount_limit_percent numeric(5,2) NOT NULL DEFAULT 10;

CREATE TABLE stock_items (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id),
    branch_id        uuid NOT NULL REFERENCES branches(id),
    product_id       uuid NOT NULL REFERENCES products(id),
    tag_no           text NOT NULL,
    gross_weight     numeric(16,3) NOT NULL,
    net_weight       numeric(16,3) NOT NULL,
    purity           numeric(8,3) NOT NULL,   -- out of 96
    labour           numeric(18,2) NOT NULL DEFAULT 0,
    stone_charges    numeric(18,2) NOT NULL DEFAULT 0,
    status           text NOT NULL DEFAULT 'in_stock',  -- in_stock | sold
    publish_to_marketplace boolean NOT NULL DEFAULT false,  -- spec section 14: opt-in, default off
    created_by       uuid REFERENCES employees(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz, deleted_by uuid, delete_reason text
);
CREATE UNIQUE INDEX stock_items_tag_unique ON stock_items (company_id, tag_no) WHERE deleted_at IS NULL;
ALTER TABLE stock_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_items USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE sales_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid REFERENCES parties(id),   -- null = walk-in cash sale (full payment required)
    customer_name      text,                          -- walk-in snapshot
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    total_amount       numeric(18,2) NOT NULL DEFAULT 0,
    discount_total     numeric(18,2) NOT NULL DEFAULT 0,
    received_amount    numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    narration          text,
    posted_amount_delta numeric(18,2),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES sales_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE sales_lines (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id   uuid NOT NULL REFERENCES sales_documents(id),
    stock_item_id uuid NOT NULL REFERENCES stock_items(id),
    tag_no        text NOT NULL,
    net_weight    numeric(16,3) NOT NULL,
    purity        numeric(8,3) NOT NULL,
    pure_weight   numeric(16,4) NOT NULL,
    gold_rate     numeric(18,2) NOT NULL,
    gold_value    numeric(18,2) NOT NULL,
    labour        numeric(18,2) NOT NULL DEFAULT 0,
    stone_charges numeric(18,2) NOT NULL DEFAULT 0,
    discount      numeric(18,2) NOT NULL DEFAULT 0,
    line_total    numeric(18,2) NOT NULL
);
CREATE INDEX sales_lines_doc_idx ON sales_lines (document_id);
ALTER TABLE sales_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE sales_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales_lines USING (
  EXISTS (SELECT 1 FROM sales_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
