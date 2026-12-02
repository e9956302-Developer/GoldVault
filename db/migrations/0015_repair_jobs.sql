-- GoldVault — Phase 3 batch 3.5: Repair Jobs (spec section 9.7)
CREATE TABLE repair_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    company_doc_no     text,   -- the claim reference printed on the job slip (spec 9.7)
    branch_serial_no   text,
    doc_date           date NOT NULL,
    item_description   text NOT NULL,
    intake_photo_ref   text,   -- attachment lands with spec 9.8; the reference is recorded from day one
    gross_weight_intake numeric(16,3) NOT NULL DEFAULT 0,
    problem            text,
    estimated_charges  numeric(18,2) NOT NULL DEFAULT 0,
    promised_date      date,
    status             text NOT NULL DEFAULT 'received',  -- received | in_workshop | ready | delivered | cancelled
    workshop_job_id    uuid,   -- optional link to an internal workshop job (spec 7), set when that module lands
    final_charges      numeric(18,2),
    paid_amount        numeric(18,2),
    delivery_weight    numeric(16,3),
    weight_difference  numeric(16,3),
    counter_session_id uuid REFERENCES counter_sessions(id),
    delivered_by       uuid REFERENCES employees(id),
    delivered_at       timestamptz,
    posted_amount_delta numeric(18,2),
    narration          text,
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES repair_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE repair_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON repair_documents USING (company_id = current_setting('app.company_id', true)::uuid);
