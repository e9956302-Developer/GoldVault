-- GoldVault — party ID (owner, 24 Dec 2026): every party carries a
-- human company-unique ID (P-0001, P-0002, ...) shown with the name
-- in searchable dropdowns. Assigned atomically at creation through
-- doc_counters (doc_type 'PARTY', year 0, nil-UUID company sequence),
-- never reused — soft-deleted parties keep theirs. Existing parties
-- are backfilled per company in creation order; the counter is seeded
-- to the highest backfilled number so new parties continue the run.

ALTER TABLE parties ADD COLUMN IF NOT EXISTS party_code_no bigint;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS party_code text;

WITH numbered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY company_id ORDER BY created_at, id) AS n
    FROM parties
   WHERE party_code_no IS NULL
)
UPDATE parties p
   SET party_code_no = numbered.n,
       party_code = 'P-' || LPAD(numbered.n::text, 4, '0')
  FROM numbered
 WHERE p.id = numbered.id;

-- Seed/raise the allocation counter per company (nil UUID = the
-- company-wide sequence row, as in numbering.service).
INSERT INTO doc_counters (company_id, branch_id, doc_type, year, last_no)
SELECT company_id, '00000000-0000-0000-0000-000000000000'::uuid, 'PARTY', 0,
       COALESCE(MAX(party_code_no), 0)
  FROM parties
 GROUP BY company_id
ON CONFLICT (company_id, branch_id, doc_type, year)
DO UPDATE SET last_no = GREATEST(doc_counters.last_no, EXCLUDED.last_no);

CREATE UNIQUE INDEX IF NOT EXISTS parties_company_party_code_uidx
  ON parties (company_id, party_code);
CREATE UNIQUE INDEX IF NOT EXISTS parties_company_party_code_no_uidx
  ON parties (company_id, party_code_no);

ALTER TABLE parties ALTER COLUMN party_code_no SET NOT NULL;
ALTER TABLE parties ALTER COLUMN party_code SET NOT NULL;
