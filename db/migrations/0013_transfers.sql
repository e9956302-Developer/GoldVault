-- GoldVault — Phase 3 batch 3.3: Inter-Branch Transfer (spec 9.3) + Counter Transfer (spec 9.5)
CREATE TABLE transfer_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    from_branch_id     uuid NOT NULL REFERENCES branches(id),
    to_branch_id       uuid NOT NULL REFERENCES branches(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',  -- draft | in_transit | received
    narration          text,
    received_by        uuid REFERENCES employees(id),
    received_at        timestamptz,
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES transfer_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE transfer_lines (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id     uuid NOT NULL REFERENCES transfer_documents(id),
    product_id      uuid NOT NULL REFERENCES products(id),
    qty             numeric(14,2) NOT NULL,
    weight          numeric(16,3) NOT NULL,
    received_qty    numeric(14,2),
    received_weight numeric(16,3)
);
CREATE INDEX transfer_lines_doc_idx ON transfer_lines (document_id);
ALTER TABLE transfer_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transfer_documents USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE transfer_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON transfer_lines USING (
  EXISTS (SELECT 1 FROM transfer_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));

CREATE TABLE counter_transfer_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    from_session_id    uuid NOT NULL REFERENCES counter_sessions(id),
    to_session_id      uuid NOT NULL REFERENCES counter_sessions(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    gold_weight        numeric(16,3) NOT NULL DEFAULT 0,
    cash_amount        numeric(18,2) NOT NULL DEFAULT 0,
    narration          text,
    corrects_document_id uuid REFERENCES counter_transfer_documents(id),  -- spec 9.5: corrections are new transfers back
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE counter_transfer_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON counter_transfer_documents USING (company_id = current_setting('app.company_id', true)::uuid);
