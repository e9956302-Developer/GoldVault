-- GoldVault — Phase 3 batch 3.4: Melting & Refining (spec section 9.6)
CREATE TABLE melting_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),  -- the refiner (spec 9.4 unified party)
    return_product_id  uuid REFERENCES products(id),          -- pure gold product receipts enter as (default)
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    expected_return_date date,
    status             text NOT NULL DEFAULT 'draft',  -- draft | open | partially_received | closed
    charge_basis       text,                            -- agreed charges, as recorded (per gram / per tola / fixed)
    narration          text,
    total_gross_weight numeric(16,3) NOT NULL DEFAULT 0,
    total_issued_pure  numeric(16,4) NOT NULL DEFAULT 0,
    posted_gold_delta  numeric(16,3),
    close_decision     text,                            -- waive | leave_owed | charge_cash (spec 7.4 pattern)
    close_gold_rate    numeric(18,2),
    close_loss         numeric(16,4),
    closed_by          uuid REFERENCES employees(id),
    closed_at          timestamptz,
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES melting_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE melting_issue_lines (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id  uuid NOT NULL REFERENCES melting_documents(id),
    product_id   uuid NOT NULL REFERENCES products(id),
    qty          numeric(14,2) NOT NULL DEFAULT 0,
    gross_weight numeric(16,3) NOT NULL,
    purity       numeric(8,3) NOT NULL,   -- out of 96
    pure_weight  numeric(16,4) NOT NULL DEFAULT 0
);
CREATE INDEX melting_issue_lines_doc_idx ON melting_issue_lines (document_id);
CREATE TABLE melting_receipts (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    job_id             uuid NOT NULL REFERENCES melting_documents(id),
    product_id         uuid NOT NULL REFERENCES products(id),  -- pure gold product received as
    company_doc_no     text,
    branch_serial_no   text,
    receipt_date       date NOT NULL,
    pure_weight        numeric(16,4) NOT NULL,
    charges_gold       numeric(16,4) NOT NULL DEFAULT 0,  -- charges taken in gold (deducted)
    charges_cash       numeric(18,2) NOT NULL DEFAULT 0,  -- charges the company owes the refiner in cash
    narration          text,
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX melting_receipts_job_idx ON melting_receipts (job_id);
ALTER TABLE melting_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON melting_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE melting_issue_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON melting_issue_lines USING (
  EXISTS (SELECT 1 FROM melting_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
ALTER TABLE melting_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON melting_receipts USING (company_id = current_setting('app.company_id', true)::uuid);
