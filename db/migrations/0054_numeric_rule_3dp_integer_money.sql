-- Numeric rule (owner, 16 Dec 2026): weights/gold max 3dp, money integer
-- rupees (no paisa), calculated money rounds nearest rupee (.5 up).
-- Existing data: money columns (numeric scale 2, except qty/percent) rounded
-- to integer; gold/weight columns stored at scale 4 rounded to 3dp.
-- Factor columns are capped at 3dp by migration 0056 (owner ruling).
-- Column types unchanged here; server guards
-- enforce the rule on every write from now on. Idempotent: a second run
-- changes 0 rows. Every column changed is logged with row count and
-- before/after totals for the Progress-chat report.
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
    SELECT table_name, column_name, numeric_scale
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND data_type = 'numeric'
      AND table_name <> 'numeric_rule_migration_log'
      AND (
        (numeric_scale = 2 AND column_name NOT IN ('qty','received_qty')
          AND column_name NOT LIKE '%percent%')
        OR
        (numeric_scale = 4 AND (column_name LIKE '%weight%' OR column_name LIKE '%gold%'
          OR column_name IN ('polish','close_loss','tot_weight','total_issued_pure')))
      )
    ORDER BY table_name, column_name
  LOOP
    EXECUTE format(
      'SELECT count(*) FILTER (WHERE %I IS NOT NULL AND %I <> round(%I, %s)), coalesce(sum(%I),0), coalesce(sum(round(%I, %s)),0) FROM %I',
      c.column_name, c.column_name, c.column_name, CASE WHEN c.numeric_scale = 2 THEN 0 ELSE 3 END,
      c.column_name, c.column_name, CASE WHEN c.numeric_scale = 2 THEN 0 ELSE 3 END, c.table_name)
    INTO changed, before_total, after_total;
    IF changed > 0 THEN
      EXECUTE format('UPDATE %I SET %I = round(%I, %s) WHERE %I IS NOT NULL AND %I <> round(%I, %s)',
        c.table_name, c.column_name, c.column_name, CASE WHEN c.numeric_scale = 2 THEN 0 ELSE 3 END,
        c.column_name, c.column_name, c.column_name, CASE WHEN c.numeric_scale = 2 THEN 0 ELSE 3 END);
      INSERT INTO numeric_rule_migration_log (table_name, column_name, rows_changed, total_before, total_after)
      VALUES (c.table_name, c.column_name, changed, before_total, after_total);
      RAISE NOTICE 'numeric rule: %.% % rows, total % -> %', c.table_name, c.column_name, changed, before_total, after_total;
    END IF;
  END LOOP;
END $$;
