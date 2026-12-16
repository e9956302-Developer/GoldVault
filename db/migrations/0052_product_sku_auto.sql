-- Product SKU auto-created, simple 1, 2, 3 branch-wise unique
-- (owner, 16 Dec 2026; plan goldvault-product-sku-auto-plan.md).
-- Products stay a company-wide master; each product records its home
-- (creating) branch for numbering and remains usable in all branches.
-- sku_no is the number, sku its text mirror ('1', '2', ...) so every
-- existing reader of products.sku keeps working. Allocation reuses
-- doc_counters (doc_type 'SKU', year 0) inside the create transaction:
-- a rolled-back save consumes nothing, a committed number is never
-- reused after delete. Idempotent where the runner allows re-apply.

ALTER TABLE products ADD COLUMN IF NOT EXISTS home_branch_id uuid REFERENCES branches(id);
ALTER TABLE products ADD COLUMN IF NOT EXISTS sku_no bigint;

-- Existing products: home branch = company's main (earliest live)
-- branch; a company with only deleted branches uses the earliest one.
UPDATE products p
   SET home_branch_id = (
         SELECT b.id FROM branches b
          WHERE b.company_id = p.company_id
          ORDER BY (b.deleted_at IS NOT NULL), b.created_at, b.id
          LIMIT 1)
 WHERE p.home_branch_id IS NULL;

-- Keep an existing numeric SKU (first occurrence per company+branch,
-- in creation order); normalise '007' to '7'. Blank, text, zero and
-- duplicate SKUs are renumbered below — no product loses identity.
WITH ranked AS (
  SELECT id, trim(sku)::bigint AS n,
         ROW_NUMBER() OVER (PARTITION BY company_id, home_branch_id, trim(sku)::bigint
                            ORDER BY created_at, id) AS rn
    FROM products
   WHERE home_branch_id IS NOT NULL AND sku_no IS NULL
     AND sku ~ '^\s*[0-9]{1,18}\s*$' AND trim(sku)::bigint > 0
)
UPDATE products p SET sku_no = r.n, sku = r.n::text
  FROM ranked r WHERE r.id = p.id AND r.rn = 1;

-- Everyone else gets the next numbers after the highest kept SKU in
-- their branch, in creation order (deleted products included, so a
-- restored product's number can never collide or be reused).
WITH base AS (
  SELECT company_id, home_branch_id, COALESCE(MAX(sku_no), 0) AS max_no
    FROM products WHERE home_branch_id IS NOT NULL
   GROUP BY company_id, home_branch_id
), todo AS (
  SELECT p.id,
         b.max_no + ROW_NUMBER() OVER (PARTITION BY p.company_id, p.home_branch_id
                                       ORDER BY p.created_at, p.id) AS n
    FROM products p
    JOIN base b ON b.company_id = p.company_id AND b.home_branch_id = p.home_branch_id
   WHERE p.sku_no IS NULL
)
UPDATE products p SET sku_no = t.n, sku = t.n::text
  FROM todo t WHERE t.id = p.id;

-- Seed each branch sequence at its highest assigned SKU.
INSERT INTO doc_counters (company_id, branch_id, doc_type, year, last_no)
SELECT company_id, home_branch_id, 'SKU', 0, MAX(sku_no)
  FROM products
 WHERE home_branch_id IS NOT NULL AND sku_no IS NOT NULL
 GROUP BY company_id, home_branch_id
ON CONFLICT (company_id, branch_id, doc_type, year)
DO UPDATE SET last_no = GREATEST(doc_counters.last_no, EXCLUDED.last_no);

-- Branch-wise uniqueness, including soft-deleted rows (never reuse).
CREATE UNIQUE INDEX IF NOT EXISTS products_company_home_branch_sku_no_key
  ON products (company_id, home_branch_id, sku_no) WHERE sku_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS products_home_branch_idx
  ON products (company_id, home_branch_id);

DO $$ BEGIN
  ALTER TABLE products ADD CONSTRAINT products_sku_no_positive
    CHECK (sku_no IS NULL OR sku_no > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE products ADD CONSTRAINT products_sku_mirrors_sku_no
    CHECK (sku_no IS NULL OR sku = sku_no::text);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
