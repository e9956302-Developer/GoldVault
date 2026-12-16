-- Factor cap (owner ruling, 16 Dec 2026): calculation factors are decimal
-- fields too — div/mul factor, waste, impurity, purity factor and the
-- labour/polish/workshop rates are max 3 decimal places on input AND in
-- storage. Existing values rounded to 3dp (half-up, Postgres round), then
-- column scale tightened 4 -> 3 so storage can never hold a 4th decimal.
-- Internal calculation chains unchanged; only factor inputs/storage cap.
-- Idempotent: second run changes 0 rows (scale already 3). Changed columns
-- logged to numeric_rule_migration_log like migration 0054.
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
      ('products', 'waste', 16),
      ('products', 'impurity', 16),
      ('products', 'div_factor', 16),
      ('products', 'mul_factor', 16),
      ('gold_cast_lines', 'waste_per_ten', 16),
      ('gold_cast_lines', 'purity_factor', 16),
      ('gold_cast_jewellery_lines', 'mul_factor', 16),
      ('gold_cast_jewellery_lines', 'div_factor', 16),
      ('jewellery_order_lines', 'polish_rate', 16),
      ('jewellery_order_lines', 'labour_rate', 16),
      ('jewellery_receive_lines', 'mul_factor', 16),
      ('jewellery_receive_lines', 'div_factor', 16),
      ('companies', 'workshop_wastage_rate', 10)
    ) AS t(table_name, column_name, prec)
  LOOP
    EXECUTE format(
      'SELECT count(*) FILTER (WHERE %I IS NOT NULL AND %I <> round(%I, 3)), coalesce(sum(%I),0), coalesce(sum(round(%I, 3)),0) FROM %I',
      c.column_name, c.column_name, c.column_name, c.column_name, c.column_name, c.table_name)
    INTO changed, before_total, after_total;
    IF changed > 0 THEN
      EXECUTE format('UPDATE %I SET %I = round(%I, 3) WHERE %I IS NOT NULL AND %I <> round(%I, 3)',
        c.table_name, c.column_name, c.column_name, c.column_name, c.column_name, c.column_name);
      INSERT INTO numeric_rule_migration_log (table_name, column_name, rows_changed, total_before, total_after)
      VALUES (c.table_name, c.column_name, changed, before_total, after_total);
      RAISE NOTICE 'factor cap 3dp: %.% % rows, total % -> %', c.table_name, c.column_name, changed, before_total, after_total;
    END IF;
    EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE numeric(%s,3)',
      c.table_name, c.column_name, c.prec);
  END LOOP;
END $$;
