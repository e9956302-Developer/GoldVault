-- GoldVault — Phase 3 batch 3.8: Jewellery Workshop (spec section 7)
ALTER TABLE employees ADD COLUMN is_karigar boolean NOT NULL DEFAULT false;
ALTER TABLE companies ADD COLUMN workshop_wastage_method text NOT NULL DEFAULT 'per_10g';  -- per_10g | percent (spec 7.3)
ALTER TABLE companies ADD COLUMN workshop_wastage_rate numeric(10,4) NOT NULL DEFAULT 0;

CREATE TABLE karigar_balances (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies(id),
    employee_id uuid REFERENCES employees(id),
    party_id    uuid REFERENCES parties(id),
    gold_balance numeric(16,3) NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX karigar_balances_holder_unique
  ON karigar_balances (company_id, COALESCE(employee_id, party_id));
ALTER TABLE karigar_balances ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON karigar_balances USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE workshop_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    karigar_employee_id uuid REFERENCES employees(id),
    karigar_party_id   uuid REFERENCES parties(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    work_description   text,
    expected_return_date date,
    linked_order_ref   text,
    status             text NOT NULL DEFAULT 'draft',  -- draft | open | partially_returned | completed | closed
    total_issued       numeric(16,3) NOT NULL DEFAULT 0,
    posted_gold_delta  numeric(16,3),
    narration          text,
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE workshop_issue_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES workshop_documents(id),
    product_id  uuid NOT NULL REFERENCES products(id),
    purity      numeric(8,3) NOT NULL DEFAULT 96,
    qty         numeric(14,2) NOT NULL DEFAULT 0,
    weight      numeric(16,3) NOT NULL,
    source      text NOT NULL DEFAULT 'stock'  -- stock | customer
);
CREATE INDEX workshop_issue_lines_doc_idx ON workshop_issue_lines (document_id);
CREATE TABLE workshop_returns (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id),
    job_id           uuid NOT NULL REFERENCES workshop_documents(id),
    company_doc_no   text,
    branch_serial_no text,
    return_date      date NOT NULL,
    total_returned   numeric(16,3) NOT NULL DEFAULT 0,
    settled_loss     numeric(16,3) NOT NULL DEFAULT 0,
    expected_loss    numeric(16,3),
    excess_loss      numeric(16,3),
    waived_loss      numeric(16,3) NOT NULL DEFAULT 0,
    charged_gold     numeric(16,3) NOT NULL DEFAULT 0,
    charged_cash_weight numeric(16,3) NOT NULL DEFAULT 0,
    charged_cash_amount numeric(18,2) NOT NULL DEFAULT 0,
    charge_gold_rate numeric(18,2),
    decision_by      uuid REFERENCES employees(id),
    decision_reason  text,
    narration        text,
    created_by       uuid REFERENCES employees(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX workshop_returns_job_idx ON workshop_returns (job_id);
CREATE TABLE workshop_return_lines (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id  uuid NOT NULL REFERENCES workshop_returns(id),
    product_id uuid NOT NULL REFERENCES products(id),
    kind       text NOT NULL DEFAULT 'finished',  -- finished | extra
    qty        numeric(14,2) NOT NULL DEFAULT 0,
    weight     numeric(16,3) NOT NULL
);
CREATE INDEX workshop_return_lines_ret_idx ON workshop_return_lines (return_id);
CREATE TABLE workshop_loss_entries (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies(id),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    job_id      uuid NOT NULL REFERENCES workshop_documents(id),
    return_id   uuid REFERENCES workshop_returns(id),
    purity      numeric(8,3) NOT NULL DEFAULT 96,
    loss_weight numeric(16,3) NOT NULL,
    excess_loss numeric(16,3) NOT NULL DEFAULT 0,
    decision    text,  -- waive | charge_gold | charge_cash | split
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workshop_charges (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies(id),
    job_id      uuid NOT NULL REFERENCES workshop_documents(id),
    return_id   uuid REFERENCES workshop_returns(id),
    employee_id uuid REFERENCES employees(id),
    party_id    uuid REFERENCES parties(id),
    amount      numeric(18,2) NOT NULL,
    gold_rate   numeric(18,2),
    status      text NOT NULL DEFAULT 'pending',  -- pending | deducted_in_payroll | paid
    payroll_id  uuid,
    created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE workshop_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workshop_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE workshop_issue_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workshop_issue_lines USING (
  EXISTS (SELECT 1 FROM workshop_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
ALTER TABLE workshop_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workshop_returns USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE workshop_return_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workshop_return_lines USING (
  EXISTS (SELECT 1 FROM workshop_returns r WHERE r.id = return_id AND r.company_id = current_setting('app.company_id', true)::uuid));
ALTER TABLE workshop_loss_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workshop_loss_entries USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE workshop_charges ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON workshop_charges USING (company_id = current_setting('app.company_id', true)::uuid);
