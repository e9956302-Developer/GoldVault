-- GoldVault — party balance transfer between counters, with receiving-
-- counter approval (owner plan, 24 Dec 2026; Lane B, on Lane A's
-- party_counter_balances from migration 0077).
--
-- A party's gold/cash balance is kept per counter and counters NEVER
-- net automatically. Moving part of a balance from one counter to
-- another is only this explicit transfer document:
--   * the sending counter's employee (or a Manager) raises a request;
--     while it is PENDING the balance stays on the sending counter —
--     nothing moves;
--   * the receiving counter's employee (or a Manager) approves or
--     rejects (with reason) on the Counters page; only approval posts
--     the two legs through the central posting service
--     (applyPartyCounterDelta), in the approval transaction, so the
--     overall party balance never changes — only its counter split.
--   * gold/amount are SIGNED in balance terms (positive = party owes
--     the shop / due, negative = advance): approval applies
--     sender -= value, receiver += value. Example: party advance
--     -3 g at counter B, due 4 g at counter A; a -3 g transfer
--     B -> A approved leaves B at 0 and A due 1 g.
--   * sign-aware validation (API, re-checked at approval under lock):
--     each non-zero leg must carry the sender balance's sign and not
--     exceed its magnitude — a transfer can never flip the sender
--     past zero or move a due/advance the sender does not hold.
-- Dual numbering (PBT) is allocated at successful request save, like
-- every other document; soft delete + append-only audit as usual.

CREATE TABLE IF NOT EXISTS party_balance_transfer_requests (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id),
    branch_id        uuid NOT NULL REFERENCES branches(id),
    party_id         uuid NOT NULL REFERENCES parties(id),
    from_counter_id  uuid NOT NULL REFERENCES cash_counters(id),
    to_counter_id    uuid NOT NULL REFERENCES cash_counters(id),
    gold             numeric(16,3) NOT NULL DEFAULT 0,  -- signed: + due, - advance
    amount           numeric(18,2) NOT NULL DEFAULT 0,  -- signed, whole rupees
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','approved','rejected','cancelled')),
    company_doc_no   text,                              -- PBT-YYYY-NNNNNN
    branch_serial_no text,                              -- PBT-<branch>-YYYY-NNNNNN
    note             text,
    requested_by     uuid REFERENCES employees(id),
    requested_at     timestamptz NOT NULL DEFAULT now(),
    approved_by      uuid REFERENCES employees(id),
    approved_at      timestamptz,
    rejected_by      uuid REFERENCES employees(id),
    rejected_at      timestamptz,
    reject_reason    text,
    cancelled_by     uuid REFERENCES employees(id),
    cancelled_at     timestamptz,
    cancel_reason    text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz,
    deleted_by       uuid REFERENCES employees(id),
    delete_reason    text,
    CONSTRAINT party_balance_transfer_counters_differ
        CHECK (from_counter_id <> to_counter_id),
    CONSTRAINT party_balance_transfer_moves_something
        CHECK (gold <> 0 OR amount <> 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS party_balance_transfer_company_doc_no_unique
    ON party_balance_transfer_requests (company_id, company_doc_no)
    WHERE company_doc_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS party_balance_transfer_branch_serial_unique
    ON party_balance_transfer_requests (company_id, branch_id, branch_serial_no)
    WHERE branch_serial_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS party_balance_transfer_company_status_idx
    ON party_balance_transfer_requests (company_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS party_balance_transfer_branch_idx
    ON party_balance_transfer_requests (company_id, branch_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS party_balance_transfer_party_idx
    ON party_balance_transfer_requests (company_id, party_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS party_balance_transfer_from_counter_idx
    ON party_balance_transfer_requests (company_id, from_counter_id, status);
CREATE INDEX IF NOT EXISTS party_balance_transfer_to_counter_idx
    ON party_balance_transfer_requests (company_id, to_counter_id, status);
ALTER TABLE party_balance_transfer_requests ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON party_balance_transfer_requests
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
