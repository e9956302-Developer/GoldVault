-- GoldVault — Phase 2 batch 2.5: Expenses, Gold Expense, Gold Conversion, Stock Conversion
-- (spec section 5; prefixes EXP/EXPR, GE/GER, CV/CVR, SC/SCR per the section 5A table)
CREATE TABLE expense_types (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES companies(id),
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE expense_types ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON expense_types USING (company_id = current_setting('app.company_id', true)::uuid);

-- Cash/gold expense entries (desktop tbl_expenseDetails carries BOTH amount and gold)
CREATE TABLE expense_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    expense_type_id    uuid REFERENCES expense_types(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    description        text,
    amount             numeric(18,2) NOT NULL DEFAULT 0,
    gold_weight        numeric(16,3) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES expense_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE expense_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON expense_documents USING (company_id = current_setting('app.company_id', true)::uuid);

-- Gold Expense (desktop tbl_GoldExpense: date, gold qty, description — the table
-- and its procedure were ABSENT from the owner's database backup, Phase 0; the
-- web module is built from the form's design per spec section 5's own caveat)
CREATE TABLE gold_expense_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    expense_type_id    uuid REFERENCES expense_types(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    description        text,
    gold_weight        numeric(16,3) NOT NULL DEFAULT 0,
    gold_rate          numeric(18,2) NOT NULL DEFAULT 0,
    amount_equivalent  numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES gold_expense_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE gold_expense_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gold_expense_documents USING (company_id = current_setting('app.company_id', true)::uuid);

-- Gold Conversion (desktop tbl_Conversian + updateConversian procedure)
CREATE TABLE conversion_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    direction          text NOT NULL,  -- 'G' gold->amount, 'A' amount->gold (desktop conversionType)
    conv_gold          numeric(16,3) NOT NULL,
    conv_amount        numeric(18,2) NOT NULL,
    gold_rate          numeric(18,2) NOT NULL,
    old_gold_balance   numeric(16,3),
    old_amount_balance numeric(18,2),
    new_gold_balance   numeric(16,3),
    new_amount_balance numeric(18,2),
    posted_gold_delta   numeric(16,3),
    posted_amount_delta numeric(18,2),
    narration          text,
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES conversion_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE conversion_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON conversion_documents USING (company_id = current_setting('app.company_id', true)::uuid);

-- Stock Conversion (desktop tbl_Product_Conv_Head = target IN, _Detail = sources OUT)
CREATE TABLE stock_conversion_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    target_product_id  uuid NOT NULL REFERENCES products(id),
    qty_up             numeric(16,3) NOT NULL DEFAULT 0,
    weight_in          numeric(16,3) NOT NULL DEFAULT 0,
    narration          text,
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES stock_conversion_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE stock_conversion_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES stock_conversion_documents(id),
    product_id  uuid NOT NULL REFERENCES products(id),
    qty         numeric(16,3) NOT NULL DEFAULT 0,
    weight      numeric(16,3) NOT NULL DEFAULT 0
);
CREATE INDEX stock_conversion_lines_doc_idx ON stock_conversion_lines (document_id);
ALTER TABLE stock_conversion_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_conversion_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE stock_conversion_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_conversion_lines USING (
  EXISTS (SELECT 1 FROM stock_conversion_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
