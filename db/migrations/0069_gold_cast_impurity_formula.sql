-- Gold Cast net weight formula (owner ruling, 16 Dec 2026):
--   Net Weight = Round(Total Weight * (96 - Impurity factor) / 96, 3)
-- The Impurity factor is now TRUE impurity out of 96 (0 = pure,
-- 96 = fully impure). Until now products.impurity stored the desktop
-- purity-out-of-96 value (e.g. 92), so existing product values convert
-- as new = 96 - old (92 -> 4), preserving every product's Gold Cast
-- result. Edge rules:
--   * impurity NULL stays NULL (no factor recorded; form/server treat
--     a missing factor as 0 = pure under the new meaning).
--   * impurity 0 converts to 96 (old purity 0 gave net 0; new impurity
--     96 also gives net 0 — semantics preserved).
--   * impurity 96 converts to 0 (old purity 96 gave net = total; new
--     impurity 0 also gives net = total).
--   * impurity < 0 or > 96 is left UNCHANGED and counted in a NOTICE:
--     such values cannot be purity-out-of-96 (some were entered as a
--     Jewellery Order labour-rate default, which also reads this
--     column) and must be corrected by hand before the product is used
--     in Gold Cast — the new 0..96 validation names the field.
-- Soft-deleted products convert too, so a restore keeps the new
-- meaning. Historical gold_cast_lines (purity_factor, net_weight and
-- every computed column) are NOT touched: posted documents and their
-- Returns keep their stored figures exactly. New lines store the
-- impurity factor as entered in the same purity_factor column.
-- Idempotent: the conversion runs once, guarded by its log row in
-- numeric_rule_migration_log (a manual re-run converts nothing).
CREATE TABLE IF NOT EXISTS numeric_rule_migration_log (
  id bigserial PRIMARY KEY,
  table_name text NOT NULL,
  column_name text NOT NULL,
  rows_changed integer NOT NULL,
  total_before numeric,
  total_after numeric,
  applied_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  changed integer;
  flagged integer;
  before_total numeric;
  after_total numeric;
BEGIN
  IF EXISTS (
    SELECT 1 FROM numeric_rule_migration_log
    WHERE table_name = 'products' AND column_name = 'impurity_gold_cast_formula_0069'
  ) THEN
    RAISE NOTICE '0069 impurity conversion already applied — skipped';
    RETURN;
  END IF;

  SELECT count(*) FILTER (WHERE impurity IS NOT NULL AND impurity >= 0 AND impurity <= 96),
         count(*) FILTER (WHERE impurity IS NOT NULL AND (impurity < 0 OR impurity > 96)),
         coalesce(sum(impurity) FILTER (WHERE impurity >= 0 AND impurity <= 96), 0),
         coalesce(sum(96 - impurity) FILTER (WHERE impurity >= 0 AND impurity <= 96), 0)
    INTO changed, flagged, before_total, after_total
    FROM products;

  UPDATE products SET impurity = 96 - impurity
   WHERE impurity IS NOT NULL AND impurity >= 0 AND impurity <= 96;

  INSERT INTO numeric_rule_migration_log (table_name, column_name, rows_changed, total_before, total_after)
  VALUES ('products', 'impurity_gold_cast_formula_0069', changed, before_total, after_total);

  RAISE NOTICE '0069 impurity conversion: % products converted (total % -> %), % out-of-range values left unchanged for manual correction',
    changed, before_total, after_total, flagged;
END $$;

COMMENT ON COLUMN products.impurity IS
  'Impurity factor: true impurity out of 96, whole number 0..96 (owner, 16 Dec 2026). Gold Cast Net = Round(Total * (96 - impurity) / 96, 3). Converted from purity-out-of-96 by migration 0069.';
COMMENT ON COLUMN gold_cast_lines.purity_factor IS
  'Impurity factor as entered on the line (true impurity out of 96) for lines saved from 16 Dec 2026; earlier lines hold the old purity-out-of-96 value and their stored net_weight is unchanged.';

-- Print label: the Gold Cast sample column headed "Purity" now shows
-- the impurity factor. Relabel seeded/existing Gold Cast templates
-- that still carry the sample heading; customised templates without
-- that exact heading are untouched.
UPDATE print_templates
   SET html_body = replace(html_body, '<th class="r">Purity</th>', '<th class="r">Impurity</th>')
 WHERE doc_type = 'gold_cast'
   AND html_body LIKE '%<th class="r">Purity</th>%';
