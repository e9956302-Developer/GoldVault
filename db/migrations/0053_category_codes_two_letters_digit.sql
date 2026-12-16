-- Product category codes: 2 letters + 1 digit (owner, 16 Dec 2026).
-- Standard categories get fixed codes: Ring RG1, Necklace NK1,
-- Bangle BG1, Bracelet BR1, Earrings ER1, Set ST1, Chain CH1,
-- Pendant PD1, Anklet AN1, Nose Pin NP1, Other OT1. New categories
-- join their family with the next free digit (Bacha Ring -> RG2),
-- suggested server-side (apps/api/src/products/category-code.ts).
--
-- Preservation rule: an existing category is recoded ONLY when its
-- name is an exact standard name (case-insensitive) AND its code is
-- blank or the old auto-suggested code (name uppercased/stripped,
-- e.g. RING, NOSEPIN — what Add Standard Categories used to write).
-- Any other code is treated as custom-edited and preserved untouched,
-- even on a standard name. Non-standard categories are never touched.
-- If the target code is already held by another live category in the
-- company (custom code), the standard category keeps its old code —
-- uniqueness wins; the owner can rename the custom code and re-run
-- Add Standard Categories, which then applies the standard code.
-- Case-variant duplicates of a standard name: only the earliest live
-- one is recoded. Soft-deleted standard categories are recoded too
-- (when no live holder blocks) so a later restore carries the code.
-- Idempotent: recoded rows no longer match blank/old, re-run is a no-op.

WITH standard(name, code, old_code) AS (
  VALUES
    ('Ring',     'RG1', 'RING'),
    ('Necklace', 'NK1', 'NECKLACE'),
    ('Bangle',   'BG1', 'BANGLE'),
    ('Bracelet', 'BR1', 'BRACELET'),
    ('Earrings', 'ER1', 'EARRINGS'),
    ('Set',      'ST1', 'SET'),
    ('Chain',    'CH1', 'CHAIN'),
    ('Pendant',  'PD1', 'PENDANT'),
    ('Anklet',   'AN1', 'ANKLET'),
    ('Nose Pin', 'NP1', 'NOSEPIN'),
    ('Other',    'OT1', 'OTHER')
),
candidates AS (
  SELECT c.id, c.company_id, s.code AS new_code,
         ROW_NUMBER() OVER (
           PARTITION BY c.company_id, s.code
           ORDER BY (c.deleted_at IS NOT NULL), c.created_at, c.id
         ) AS rn
    FROM product_categories c
    JOIN standard s ON lower(c.name) = lower(s.name)
   WHERE c.code IS NULL OR btrim(c.code) = '' OR upper(btrim(c.code)) = s.old_code
)
UPDATE product_categories c
   SET code = cand.new_code
  FROM candidates cand
 WHERE c.id = cand.id
   AND cand.rn = 1
   AND NOT EXISTS (
     SELECT 1 FROM product_categories other
      WHERE other.company_id = c.company_id
        AND other.id <> c.id
        AND other.deleted_at IS NULL
        AND lower(other.code) = lower(cand.new_code)
   );

-- Codes stay unique per company among live categories (0046, re-asserted).
CREATE UNIQUE INDEX IF NOT EXISTS product_categories_live_code
  ON product_categories (company_id, lower(code))
  WHERE deleted_at IS NULL AND code IS NOT NULL AND code <> '';
