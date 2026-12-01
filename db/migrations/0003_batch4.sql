-- GoldVault — Phase 1 batch 4 support (spec sections 8, 8A, 9.11)

-- A counter can have at most ONE open session at a time (spec section 8).
CREATE UNIQUE INDEX IF NOT EXISTS counter_sessions_one_open
  ON counter_sessions (counter_id) WHERE closed_at IS NULL;

-- Document numbers are assigned at POSTING (successful save), not at draft
-- creation (spec section 8A) — so they stay NULL while a document is a draft.
ALTER TABLE opening_balance_documents ALTER COLUMN company_doc_no DROP NOT NULL;
ALTER TABLE opening_balance_documents ALTER COLUMN branch_serial_no DROP NOT NULL;
ALTER TABLE opening_stock_documents   ALTER COLUMN company_doc_no DROP NOT NULL;
ALTER TABLE opening_stock_documents   ALTER COLUMN branch_serial_no DROP NOT NULL;

-- Numbering note: the company-wide sequence row in doc_counters uses the nil
-- UUID as branch_id (a real value, so the primary key and the atomic upsert
-- behave) — see NumberingService.
