-- GoldVault — Phase 4 batch 4.1: party ledger journal (spec section 10)
-- Every party balance movement is journaled by PostingService.applyPartyDelta
-- when the caller supplies the document reference; the Party Ledger report
-- (opening / movements / closing for any period) reads this journal.
CREATE TABLE party_ledger_entries (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    party_id     uuid NOT NULL REFERENCES parties(id),
    entity_table text NOT NULL,
    entity_id    uuid NOT NULL,
    document_no  text,
    doc_date     date NOT NULL,
    d_gold       numeric(16,3) NOT NULL DEFAULT 0,
    d_amount     numeric(18,2) NOT NULL DEFAULT 0,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX party_ledger_party_idx ON party_ledger_entries (party_id, doc_date, created_at);
ALTER TABLE party_ledger_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON party_ledger_entries USING (company_id = current_setting('app.company_id', true)::uuid);
