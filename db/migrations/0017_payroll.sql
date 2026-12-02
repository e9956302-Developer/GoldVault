-- GoldVault — Phase 3 batch 3.7: Monthly Payroll (spec section 6.5)
CREATE TABLE payroll_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    month              date NOT NULL,  -- first of month
    company_doc_no     text,
    branch_serial_no   text,
    status             text NOT NULL DEFAULT 'draft',  -- draft | finalised
    total_gross        numeric(18,2) NOT NULL DEFAULT 0,
    total_bonuses      numeric(18,2) NOT NULL DEFAULT 0,
    total_deductions   numeric(18,2) NOT NULL DEFAULT 0,
    total_net          numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    finalised_by       uuid REFERENCES employees(id),
    finalised_at       timestamptz,
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text,
    UNIQUE (branch_id, month)
);
CREATE TABLE payroll_lines (
    id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_id                uuid NOT NULL REFERENCES payroll_documents(id),
    employee_id               uuid NOT NULL REFERENCES employees(id),
    pay_method                text NOT NULL,
    monthly_salary            numeric(18,2) NOT NULL DEFAULT 0,
    days_in_month             int NOT NULL,
    payable_days              numeric(6,1) NOT NULL DEFAULT 0,
    unpaid_units              numeric(6,1) NOT NULL DEFAULT 0,
    gross_pay                 numeric(18,2) NOT NULL DEFAULT 0,
    bonus_total               numeric(18,2) NOT NULL DEFAULT 0,
    advance_outstanding_before numeric(18,2) NOT NULL DEFAULT 0,
    advance_deduction         numeric(18,2) NOT NULL DEFAULT 0,  -- typed manually (spec 6.3)
    other_deductions          jsonb NOT NULL DEFAULT '[]',       -- [{note, amount}] e.g. workshop loss charges
    other_deductions_total    numeric(18,2) NOT NULL DEFAULT 0,
    net_pay                   numeric(18,2) NOT NULL DEFAULT 0
);
CREATE INDEX payroll_lines_payroll_idx ON payroll_lines (payroll_id);
ALTER TABLE payroll_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payroll_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE payroll_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payroll_lines USING (
  EXISTS (SELECT 1 FROM payroll_documents d WHERE d.id = payroll_id AND d.company_id = current_setting('app.company_id', true)::uuid));
