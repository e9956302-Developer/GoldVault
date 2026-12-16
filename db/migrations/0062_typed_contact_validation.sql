-- Typed contact validation (owner, 16 Dec 2026): where a mobile
-- number / CNIC / email is expected, only that type of data is
-- allowed. Canonical stored forms, enforced by the API guard on
-- every write from now on (apps/api/src/common/validate.ts):
--   mobile  03XX-XXXXXXX    (+92 / 0092 / 92 prefixes accepted)
--   CNIC    XXXXX-XXXXXXX-X (13 digits)
--   email   trimmed, lower-cased
-- Existing data: values that normalise are rewritten canonical,
-- blanks become NULL (optional columns), and values that cannot
-- normalise are left untouched and flagged in
-- typed_validation_flags for manual fixing — never silently dropped
-- or mangled. Idempotent: a second run changes 0 rows and adds no
-- duplicate flags.

CREATE TABLE IF NOT EXISTS typed_validation_flags (
  id bigserial PRIMARY KEY,
  table_name text NOT NULL,
  column_name text NOT NULL,
  row_id text,
  invalid_value text NOT NULL,
  expected_format text NOT NULL,
  flagged_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (table_name, column_name, row_id, invalid_value)
);

CREATE OR REPLACE FUNCTION gv_normalize_pk_mobile(v text) RETURNS text AS $$
DECLARE d text;
BEGIN
  IF v IS NULL OR btrim(v) = '' OR v ~ '[A-Za-z]' THEN RETURN NULL; END IF;
  d := regexp_replace(v, '\D', '', 'g');
  IF d LIKE '0092%' THEN d := substr(d, 5);
  ELSIF d LIKE '92%' AND length(d) = 12 THEN d := substr(d, 3);
  ELSIF d LIKE '0%' THEN d := substr(d, 2);
  END IF;
  IF d !~ '^3\d{9}$' THEN RETURN NULL; END IF;
  RETURN '0' || substr(d, 1, 3) || '-' || substr(d, 4);
END $$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION gv_normalize_cnic(v text) RETURNS text AS $$
DECLARE d text;
BEGIN
  IF v IS NULL OR btrim(v) = '' OR v ~ '[A-Za-z]' THEN RETURN NULL; END IF;
  d := regexp_replace(v, '\D', '', 'g');
  IF d !~ '^\d{13}$' THEN RETURN NULL; END IF;
  RETURN substr(d, 1, 5) || '-' || substr(d, 6, 7) || '-' || substr(d, 13);
END $$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION gv_normalize_email(v text) RETURNS text AS $$
DECLARE s text := lower(btrim(coalesce(v, '')));
BEGIN
  IF s = '' OR length(s) > 254
     OR s !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
     OR length(substr(s, length(s) - position('.' in reverse(s)) + 2)) < 2
     OR substr(s, length(s) - position('.' in reverse(s)) + 2) ~ '\d'
  THEN RETURN NULL; END IF;
  RETURN s;
END $$ LANGUAGE plpgsql IMMUTABLE;

DO $$
DECLARE
  c record;
  fn text;
  fmt text;
  changed integer;
  flagged integer;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('parties', 'mobile', 'mobile', true),
      ('parties', 'cnic', 'cnic', true),
      ('employees', 'phone', 'mobile', true),
      ('employees', 'cnic', 'cnic', true),
      ('employees', 'login_email', 'email', false),
      ('companies', 'phone', 'mobile', true),
      ('companies', 'email', 'email', true),
      ('branches', 'phone', 'mobile', true),
      ('branches', 'email', 'email', true),
      ('old_gold_purchase_documents', 'seller_phone', 'mobile', true),
      ('old_gold_purchase_documents', 'seller_cnic', 'cnic', true),
      ('trial_requests', 'email', 'email', false),
      ('trial_requests', 'phone', 'mobile', false),
      ('trial_requests', 'whatsapp', 'mobile', false)
    ) AS t(table_name, column_name, kind, optional)
    WHERE EXISTS (
      SELECT 1 FROM information_schema.columns ic
      WHERE ic.table_schema = 'public'
        AND ic.table_name = t.table_name AND ic.column_name = t.column_name
    )
  LOOP
    fn := CASE c.kind
      WHEN 'mobile' THEN 'gv_normalize_pk_mobile'
      WHEN 'cnic' THEN 'gv_normalize_cnic'
      ELSE 'gv_normalize_email' END;
    fmt := CASE c.kind
      WHEN 'mobile' THEN '0300-1234567'
      WHEN 'cnic' THEN '35202-1234567-1'
      ELSE 'name@example.com' END;

    -- Flag values that cannot normalise (left untouched for fixing).
    EXECUTE format(
      'INSERT INTO typed_validation_flags (table_name, column_name, row_id, invalid_value, expected_format)
       SELECT %L, %L, id::text, %I, %L FROM %I
       WHERE %I IS NOT NULL AND btrim(%I) <> '''' AND %s(%I) IS NULL
       ON CONFLICT DO NOTHING',
      c.table_name, c.column_name, c.column_name, fmt, c.table_name,
      c.column_name, c.column_name, fn, c.column_name);
    GET DIAGNOSTICS flagged = ROW_COUNT;

    -- Rewrite normalisable values canonical; blanks -> NULL when optional.
    IF c.optional THEN
      EXECUTE format(
        'UPDATE %I SET %I = %s(%I)
         WHERE %I IS NOT NULL AND (%s(%I) IS NOT NULL OR btrim(%I) = '''')
           AND %I IS DISTINCT FROM %s(%I)',
        c.table_name, c.column_name, fn, c.column_name,
        c.column_name, fn, c.column_name, c.column_name,
        c.column_name, fn, c.column_name);
    ELSE
      EXECUTE format(
        'UPDATE %I SET %I = %s(%I)
         WHERE %s(%I) IS NOT NULL AND %I IS DISTINCT FROM %s(%I)',
        c.table_name, c.column_name, fn, c.column_name,
        fn, c.column_name, c.column_name, fn, c.column_name);
    END IF;
    GET DIAGNOSTICS changed = ROW_COUNT;

    IF changed > 0 OR flagged > 0 THEN
      RAISE NOTICE 'typed validation: %.% % normalised, % flagged invalid',
        c.table_name, c.column_name, changed, flagged;
    END IF;
  END LOOP;
END $$;
