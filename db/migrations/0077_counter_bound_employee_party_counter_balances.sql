-- GoldVault — counter-bound employee + counter-wise party balances
-- (owner plan, 24 Dec 2026; Lane A core).
--
-- 1. An employee is assigned EXACTLY ONE counter in their branch:
--    employee_counters collapses to the first usable assignment
--    (live same-company counter, employee's own branch first, then
--    counter creation order) and a unique index keeps it that way.
--    Reassignment is an API action (counters.manage): it replaces the
--    row, is audited old -> new, and is refused while the employee
--    has an open session on the old counter (close first; the new
--    binding is effective from the next session).
-- 2. party_counter_balances: the party master stays ONE shared
--    company record, but its gold/cash balance is kept per counter
--    (company + branch + counter + party) alongside the existing
--    overall party_balances row. The central posting service moves
--    BOTH in the document's transaction, so overall always equals
--    the sum of the counter rows. counter_id NULL is the explicit
--    UNASSIGNED bucket (a branch with no counter yet, or a balance
--    that still needs allocation) — never automatic netting between
--    counters; moving a balance between counters is only ever an
--    explicit authorised transfer document (separate lane).
-- 3. Existing overall balances are allocated to the default (first
--    live) counter of the branch of the party's latest opening
--    balance document, else the company's first branch's default
--    counter, else the unassigned bucket. Overall is preserved
--    exactly; a Manager can reallocate afterwards only through the
--    explicit transfer flow. Idempotent: the backfill skips parties
--    that already have counter rows, so a re-run changes 0 rows.
-- 4. Opening balance lines gain counter_id (counter-wise openings;
--    NULL = default-counter allocation at posting).
-- 5. Party ledger entries gain branch/counter/session/employee so
--    reports can filter counter/employee (historical rows stay NULL).

-- Report before collapsing: employees holding more than one counter.
DO $$
DECLARE
  r record;
  n int;
BEGIN
  SELECT COUNT(*) INTO n FROM (
    SELECT employee_id FROM employee_counters
     GROUP BY employee_id HAVING COUNT(*) > 1
  ) multi;
  RAISE NOTICE '0077 single-counter employee: % employee(s) hold multiple counter assignments and will be collapsed to one', n;
  FOR r IN
    SELECT e.id AS employee_id, e.full_name, e.company_id,
           COUNT(*) AS counter_count,
           string_agg(COALESCE(c.name, ec.counter_id::text), ', '
                      ORDER BY c.created_at NULLS LAST, c.name NULLS LAST) AS counters
      FROM employee_counters ec
      JOIN employees e ON e.id = ec.employee_id
      LEFT JOIN cash_counters c ON c.id = ec.counter_id
     GROUP BY e.id, e.full_name, e.company_id
    HAVING COUNT(*) > 1
     ORDER BY e.full_name
  LOOP
    RAISE NOTICE '0077 collapse: employee % (%) company % had % counters: %',
      r.employee_id, r.full_name, r.company_id, r.counter_count, r.counters;
  END LOOP;
END $$;

ALTER TABLE employee_counters ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE employee_counters ADD COLUMN IF NOT EXISTS assigned_by uuid REFERENCES employees(id);

-- The keeper counter per employee: first usable assignment. Only a
-- live counter of the employee's own company can be kept; the
-- employee's single branch wins over another branch's counter.
DROP TABLE IF EXISTS single_counter_keeper;
CREATE TEMP TABLE single_counter_keeper ON COMMIT DROP AS
WITH ranked AS (
  SELECT ec.employee_id, ec.counter_id,
         ROW_NUMBER() OVER (
           PARTITION BY ec.employee_id
           ORDER BY (c.id IS NOT NULL AND c.branch_id = e.branch_id) DESC,
                    (c.id IS NOT NULL) DESC,
                    c.created_at ASC NULLS LAST, c.name ASC NULLS LAST,
                    ec.counter_id ASC
         ) AS rn,
         (c.id IS NOT NULL) AS usable
    FROM employee_counters ec
    JOIN employees e ON e.id = ec.employee_id
    LEFT JOIN cash_counters c ON c.id = ec.counter_id
     AND c.company_id = e.company_id AND c.deleted_at IS NULL
)
SELECT employee_id, counter_id FROM ranked WHERE rn = 1 AND usable;

-- Collapse: every assignment row that is not the keeper goes (an
-- employee whose assignments were all deleted/foreign counters ends
-- unassigned and is told to ask the Manager for a counter).
DELETE FROM employee_counters ec
 WHERE NOT EXISTS (
   SELECT 1 FROM single_counter_keeper k
    WHERE k.employee_id = ec.employee_id AND k.counter_id = ec.counter_id
 );

-- One counter per employee, enforced by the database from here on.
CREATE UNIQUE INDEX IF NOT EXISTS employee_counters_one_counter_per_employee
    ON employee_counters (employee_id);

-- ============ counter-wise party balances ============
CREATE TABLE IF NOT EXISTS party_counter_balances (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL REFERENCES companies(id),
    branch_id      uuid REFERENCES branches(id),       -- NULL only with counter NULL (no branch known)
    counter_id     uuid REFERENCES cash_counters(id),  -- NULL = unassigned bucket
    party_id       uuid NOT NULL REFERENCES parties(id),
    gold_balance   numeric(16,3) NOT NULL DEFAULT 0,   -- positive = party owes the shop
    amount_balance numeric(18,2) NOT NULL DEFAULT 0,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
-- One row per (company, branch, counter, party); COALESCE makes the
-- NULL-counter unassigned bucket unique too (plain UNIQUE would not).
CREATE UNIQUE INDEX IF NOT EXISTS party_counter_balances_unique
    ON party_counter_balances (
      company_id,
      COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
      COALESCE(counter_id, '00000000-0000-0000-0000-000000000000'::uuid),
      party_id
    );
CREATE INDEX IF NOT EXISTS party_counter_balances_party_idx
    ON party_counter_balances (company_id, party_id);
CREATE INDEX IF NOT EXISTS party_counter_balances_counter_idx
    ON party_counter_balances (company_id, counter_id);
ALTER TABLE party_counter_balances ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON party_counter_balances
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Backfill: allocate each existing overall balance to a default
-- counter (see header). Zero balances need no row (preview reads 0).
INSERT INTO party_counter_balances (company_id, branch_id, counter_id, party_id, gold_balance, amount_balance)
SELECT pb.company_id, alloc.branch_id, alloc.counter_id, pb.party_id,
       pb.gold_balance, pb.amount_balance
  FROM party_balances pb
  JOIN parties p ON p.id = pb.party_id AND p.company_id = pb.company_id
  LEFT JOIN LATERAL (
    -- Branch of the party's latest opening balance document, else
    -- the company's first live branch.
    SELECT COALESCE(
             (SELECT d.branch_id
                FROM opening_balance_lines l
                JOIN opening_balance_documents d
                  ON d.id = l.document_id AND d.company_id = pb.company_id
               WHERE l.party_id = pb.party_id
               ORDER BY d.created_at DESC
               LIMIT 1),
             (SELECT b.id FROM branches b
               WHERE b.company_id = pb.company_id AND b.deleted_at IS NULL
               ORDER BY b.created_at, b.name, b.id
               LIMIT 1)
           ) AS branch_id
  ) br ON true
  LEFT JOIN LATERAL (
    SELECT br.branch_id,
           (SELECT c.id FROM cash_counters c
             WHERE c.company_id = pb.company_id
               AND c.branch_id = br.branch_id
               AND c.deleted_at IS NULL
             ORDER BY c.created_at, c.name, c.id
             LIMIT 1) AS counter_id
  ) alloc ON true
 WHERE (pb.gold_balance <> 0 OR pb.amount_balance <> 0)
   AND NOT EXISTS (
     SELECT 1 FROM party_counter_balances x
      WHERE x.company_id = pb.company_id AND x.party_id = pb.party_id
   );

-- ============ counter-wise opening balances ============
ALTER TABLE opening_balance_lines
  ADD COLUMN IF NOT EXISTS counter_id uuid REFERENCES cash_counters(id);

-- ============ ledger counter context (reports filter) ============
ALTER TABLE party_ledger_entries ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE party_ledger_entries ADD COLUMN IF NOT EXISTS counter_id uuid REFERENCES cash_counters(id);
ALTER TABLE party_ledger_entries ADD COLUMN IF NOT EXISTS counter_session_id uuid REFERENCES counter_sessions(id);
ALTER TABLE party_ledger_entries ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES employees(id);
CREATE INDEX IF NOT EXISTS party_ledger_counter_idx
    ON party_ledger_entries (company_id, counter_id, doc_date);
