-- GoldVault — Phase 2 batch 2.1: Gold/Cash documents + counter movements
-- (spec sections 3 rule 6/7, 5A, 8; conversion ruling = decision 21)

-- Every settlement at a counter is a movement against its open session, so the
-- expected closing = opening + SUM(movements) (spec section 8).
CREATE TABLE counter_movements (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    session_id   uuid NOT NULL REFERENCES counter_sessions(id),
    entity_table text NOT NULL,
    entity_id    uuid NOT NULL,
    document_no  text,
    gold_delta   numeric(16,3) NOT NULL DEFAULT 0,
    amount_delta numeric(18,2) NOT NULL DEFAULT 0,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX counter_movements_session_idx ON counter_movements (session_id);
ALTER TABLE counter_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON counter_movements USING (company_id = current_setting('app.company_id', true)::uuid);

-- Gold/Cash Receive (GR) and Gold/Cash Payment (GP) documents. Settlement
-- fields live in the HEADER (spec section 3 rule 6). Two gold/amount legs
-- mirror the desktop rows (Recv_Gold/Recv_Gold2 etc.). This is the ONLY
-- document family carrying a gold conversion (decision 21):
-- conv_type 1 = none, 2 = Gold -> Amount, 3 = Amount -> Gold.
-- posted_*_delta records the exact balance effect applied at posting, so a
-- Return negates the RECORDED effect (spec section 5A) whatever the balance
-- has done since.
CREATE TABLE gold_cash_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    kind               text NOT NULL CHECK (kind IN ('receive', 'payment')),
    party_id           uuid NOT NULL REFERENCES parties(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',   -- draft | posted
    gold_1             numeric(16,3) NOT NULL DEFAULT 0,
    amount_1           numeric(18,2) NOT NULL DEFAULT 0,
    gold_2             numeric(16,3) NOT NULL DEFAULT 0,
    amount_2           numeric(18,2) NOT NULL DEFAULT 0,
    conv_type          smallint NOT NULL DEFAULT 1 CHECK (conv_type IN (1, 2, 3)),
    gold_convert       numeric(16,3) NOT NULL DEFAULT 0,
    amount_convert     numeric(18,2) NOT NULL DEFAULT 0,
    counter_session_id uuid REFERENCES counter_sessions(id),
    narration          text,
    posted_gold_delta  numeric(16,3),
    posted_amount_delta numeric(18,2),
    is_return          boolean NOT NULL DEFAULT false,
    original_document_id uuid REFERENCES gold_cash_documents(id),
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX gold_cash_documents_party_idx ON gold_cash_documents (party_id, doc_date);
ALTER TABLE gold_cash_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gold_cash_documents USING (company_id = current_setting('app.company_id', true)::uuid);
