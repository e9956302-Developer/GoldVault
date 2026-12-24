-- GoldVault — counter-wise product inventory (owner plan, 24 Dec
-- 2026; Lane C, following 0077 counter-wise party balances).
--
-- 1. The product master stays ONE shared company record, but its
--    inventory (qty + weight, the existing branch_stock model) is
--    kept per counter in counter_stock (company + branch + counter
--    + product) alongside the existing branch_stock branch total.
--    The central posting service moves BOTH in the document's
--    transaction, so a branch total always equals the sum of its
--    counter rows and the company total is the sum of branches.
--    counter_id NULL is the explicit UNASSIGNED bucket (a branch
--    with no counter yet) — never automatic netting between
--    counters; moving stock between counters is only ever an
--    explicit counter_stock_transfers request approved by the
--    receiving counter (pending until approved, stock stays at the
--    sending counter).
-- 2. Tagged stock items belong to a counter: stock_items.counter_id
--    (NULL = unassigned bucket). A sale deducts the tag's counter,
--    its Return restores the same counter; a tag moves counter
--    only through an approved stock transfer.
-- 3. Opening stock lines gain counter_id (counter-wise openings;
--    NULL = default allocation at posting, totals preserved).
-- 4. Existing branch stock is allocated to the branch's default
--    (first live) counter, else the unassigned bucket; existing
--    tags likewise. Branch/company totals are preserved exactly.
--    Idempotent: backfills skip rows that already have a counter
--    allocation, so a re-run changes 0 rows.

-- ============ counter-wise product inventory ============
CREATE TABLE IF NOT EXISTS counter_stock (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES companies(id),
    branch_id  uuid NOT NULL REFERENCES branches(id),
    counter_id uuid REFERENCES cash_counters(id),  -- NULL = unassigned bucket
    product_id uuid NOT NULL REFERENCES products(id),
    qty        numeric(16,3) NOT NULL DEFAULT 0,
    weight     numeric(16,3) NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
-- One row per (company, branch, counter, product); COALESCE makes
-- the NULL-counter unassigned bucket unique too (plain UNIQUE
-- would not), mirroring party_counter_balances (0077).
CREATE UNIQUE INDEX IF NOT EXISTS counter_stock_unique
    ON counter_stock (
      company_id, branch_id,
      COALESCE(counter_id, '00000000-0000-0000-0000-000000000000'::uuid),
      product_id
    );
CREATE INDEX IF NOT EXISTS counter_stock_product_idx
    ON counter_stock (company_id, product_id);
CREATE INDEX IF NOT EXISTS counter_stock_counter_idx
    ON counter_stock (company_id, counter_id);
ALTER TABLE counter_stock ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON counter_stock
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Backfill: allocate each existing branch-stock row to the branch
-- default counter (first live), else the unassigned bucket. Zero
-- rows need no allocation (breakdown reads 0). Skips any
-- (company, branch, product) that already has counter rows.
INSERT INTO counter_stock (company_id, branch_id, counter_id, product_id, qty, weight)
SELECT bs.company_id, bs.branch_id,
       (SELECT c.id FROM cash_counters c
         WHERE c.company_id = bs.company_id
           AND c.branch_id = bs.branch_id
           AND c.deleted_at IS NULL
         ORDER BY c.created_at, c.name, c.id
         LIMIT 1),
       bs.product_id, bs.qty, bs.weight
  FROM branch_stock bs
 WHERE (bs.qty <> 0 OR bs.weight <> 0)
   AND NOT EXISTS (
     SELECT 1 FROM counter_stock x
      WHERE x.company_id = bs.company_id
        AND x.branch_id = bs.branch_id
        AND x.product_id = bs.product_id
   );

-- ============ tagged stock items belong to a counter ============
ALTER TABLE stock_items
  ADD COLUMN IF NOT EXISTS counter_id uuid REFERENCES cash_counters(id);
CREATE INDEX IF NOT EXISTS stock_items_counter_idx
    ON stock_items (company_id, counter_id);

-- Existing tags: the branch default counter (same allocation as
-- the branch stock above, which includes the tags' qty/weight),
-- else stay unassigned (NULL) until a counter exists / transfer.
UPDATE stock_items i
   SET counter_id = (SELECT c.id FROM cash_counters c
                      WHERE c.company_id = i.company_id
                        AND c.branch_id = i.branch_id
                        AND c.deleted_at IS NULL
                      ORDER BY c.created_at, c.name, c.id
                      LIMIT 1)
 WHERE i.counter_id IS NULL;

-- ============ counter-wise opening stock ============
ALTER TABLE opening_stock_lines
  ADD COLUMN IF NOT EXISTS counter_id uuid REFERENCES cash_counters(id);

-- ============ explicit counter stock transfers ============
-- A transfer request stays PENDING (stock remains at the sending
-- counter) until the receiving counter approves it; rejection
-- needs a reason. One request moves one product quantity/weight,
-- or one tagged item (stock_item_id set, qty 1 at gross weight).
-- Approval moves counter_stock (and the tag's counter) only —
-- the branch total does not change. History is this table:
-- product/tag, from/to counters, qty/weight, requested/decided
-- by + dates, status, reject reason.
CREATE TABLE IF NOT EXISTS counter_stock_transfers (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL REFERENCES companies(id),
    branch_id      uuid NOT NULL REFERENCES branches(id),
    from_counter_id uuid NOT NULL REFERENCES cash_counters(id),
    to_counter_id   uuid NOT NULL REFERENCES cash_counters(id),
    product_id     uuid NOT NULL REFERENCES products(id),
    stock_item_id  uuid REFERENCES stock_items(id),
    qty            numeric(16,3) NOT NULL DEFAULT 0,
    weight         numeric(16,3) NOT NULL DEFAULT 0,
    status         text NOT NULL DEFAULT 'pending',  -- pending | approved | rejected
    narration      text,
    requested_by   uuid REFERENCES employees(id),
    requested_at   timestamptz NOT NULL DEFAULT now(),
    decided_by     uuid REFERENCES employees(id),
    decided_at     timestamptz,
    reject_reason  text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT counter_stock_transfers_counters_differ
      CHECK (from_counter_id <> to_counter_id),
    CONSTRAINT counter_stock_transfers_status
      CHECK (status IN ('pending', 'approved', 'rejected'))
);
CREATE INDEX IF NOT EXISTS counter_stock_transfers_company_idx
    ON counter_stock_transfers (company_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS counter_stock_transfers_to_idx
    ON counter_stock_transfers (company_id, to_counter_id, status);
ALTER TABLE counter_stock_transfers ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON counter_stock_transfers
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
