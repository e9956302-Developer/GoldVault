-- Product integer factors (owner, 16 Dec 2026): impurity factor, div
-- factor, multiplication factor and labour per gram are whole numbers.
-- Existing values round to integer (half-up), column scale tightens to
-- 0, div factor blank/zero becomes the default 96 and the column
-- default is 96 for every future insert. Transaction line copies
-- (Gold Cast purity/impurity factor, GCJ/JR mul/div) tighten the same
-- way so stored lines match the integer rule. Jeweller labour column
-- is retained for history only — no longer entered or used.
-- Idempotent: second run changes 0 rows. Changed columns logged to
-- numeric_rule_migration_log like migrations 0054/0056.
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
  c record;
  changed integer;
  before_total numeric;
  after_total numeric;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('products', 'impurity', 16),
      ('products', 'div_factor', 16),
      ('products', 'mul_factor', 16),
      ('products', 'per_gram_lab', 18),
      ('gold_cast_lines', 'purity_factor', 16),
      ('gold_cast_jewellery_lines', 'mul_factor', 16),
      ('gold_cast_jewellery_lines', 'div_factor', 16),
      ('jewellery_receive_lines', 'mul_factor', 16),
      ('jewellery_receive_lines', 'div_factor', 16)
    ) AS t(table_name, column_name, prec)
  LOOP
    EXECUTE format(
      'SELECT count(*) FILTER (WHERE %I IS NOT NULL AND %I <> round(%I, 0)), coalesce(sum(%I),0), coalesce(sum(round(%I, 0)),0) FROM %I',
      c.column_name, c.column_name, c.column_name, c.column_name, c.column_name, c.table_name)
    INTO changed, before_total, after_total;
    IF changed > 0 THEN
      EXECUTE format('UPDATE %I SET %I = round(%I, 0) WHERE %I IS NOT NULL AND %I <> round(%I, 0)',
        c.table_name, c.column_name, c.column_name, c.column_name, c.column_name, c.column_name);
      INSERT INTO numeric_rule_migration_log (table_name, column_name, rows_changed, total_before, total_after)
      VALUES (c.table_name, c.column_name, changed, before_total, after_total);
      RAISE NOTICE 'integer factors: %.% % rows, total % -> %', c.table_name, c.column_name, changed, before_total, after_total;
    END IF;
    EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE numeric(%s,0)',
      c.table_name, c.column_name, c.prec);
  END LOOP;
END $$;

-- Div factor default 96: blank (NULL) or zero (invalid divider) rows
-- take 96; every future insert that omits it gets 96.
UPDATE products SET div_factor = 96 WHERE div_factor IS NULL OR div_factor = 0;
ALTER TABLE products ALTER COLUMN div_factor SET DEFAULT 96;

COMMENT ON COLUMN products.labour_jeweller IS
  'Retired 16 Dec 2026 (owner): retained for history, not entered or used.';
