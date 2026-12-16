-- Phone fields accept BOTH mobile and landline (owner, 16 Dec 2026:
-- "both formats Landline and phone"). Mobile-only fields (parties
-- mobile, WhatsApp) stay mobile-only. Canonical stored forms,
-- enforced by the API guard (apps/api/src/common/validate.ts):
--   mobile    03XX-XXXXXXX
--   landline  0XX(X)-XXXXXX(X)  e.g. 042-3578123, 051-1234567,
--             021-34567890, 0992-123456 (+92 / 0092 accepted)
-- Existing phone values that normalise are rewritten canonical
-- (including landlines flagged invalid by 0062, whose flags are
-- cleared); values that still cannot normalise stay untouched and
-- flagged. Idempotent: a second run changes 0 rows.

CREATE OR REPLACE FUNCTION gv_normalize_pk_phone(v text) RETURNS text AS $$
DECLARE
  d text;
  area_len integer := 3;
  subscriber text;
BEGIN
  -- Mobile first (0062 function, created by that migration).
  IF gv_normalize_pk_mobile(v) IS NOT NULL THEN
    RETURN gv_normalize_pk_mobile(v);
  END IF;
  IF v IS NULL OR btrim(v) = '' OR v ~ '[A-Za-z]' THEN RETURN NULL; END IF;
  d := regexp_replace(v, '\D', '', 'g');
  IF d LIKE '0092%' THEN d := '0' || substr(d, 5);
  ELSIF d LIKE '92%' AND length(d) BETWEEN 11 AND 12 THEN d := '0' || substr(d, 3);
  END IF;
  -- Landline: trunk 0, area code (2nd digit 2,4-9; 03 is mobile),
  -- 10-11 digits total, subscriber 6-8 digits not starting 0/1.
  IF d !~ '^0[24-9]\d{8,9}$' THEN RETURN NULL; END IF;
  IF position('-' in v) > 0
     AND length(regexp_replace(split_part(v, '-', 1), '\D', '', 'g')) BETWEEN 3 AND 4
     AND regexp_replace(split_part(v, '-', 1), '\D', '', 'g') LIKE '0%'
     AND regexp_replace(split_part(v, '-', 1), '\D', '', 'g') NOT LIKE '0092%' THEN
    area_len := length(regexp_replace(split_part(v, '-', 1), '\D', '', 'g'));
  END IF;
  subscriber := substr(d, area_len + 1);
  IF length(subscriber) < 6 OR length(subscriber) > 8
     OR subscriber LIKE '0%' THEN RETURN NULL; END IF;
  RETURN substr(d, 1, area_len) || '-' || subscriber;
END $$ LANGUAGE plpgsql IMMUTABLE;

DO $$
DECLARE
  c record;
  changed integer;
  flagged integer;
  cleared integer;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('employees', 'phone', true),
      ('companies', 'phone', true),
      ('branches', 'phone', true),
      ('old_gold_purchase_documents', 'seller_phone', true),
      ('trial_requests', 'phone', false)
    ) AS t(table_name, column_name, optional)
    WHERE EXISTS (
      SELECT 1 FROM information_schema.columns ic
      WHERE ic.table_schema = 'public'
        AND ic.table_name = t.table_name AND ic.column_name = t.column_name
    )
  LOOP
    -- Flag values that still cannot normalise (left untouched).
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'typed_validation_flags') THEN
      EXECUTE format(
        'INSERT INTO typed_validation_flags (table_name, column_name, row_id, invalid_value, expected_format)
         SELECT %L, %L, id::text, %I, %L FROM %I
         WHERE %I IS NOT NULL AND btrim(%I) <> '''' AND gv_normalize_pk_phone(%I) IS NULL
         ON CONFLICT DO NOTHING',
        c.table_name, c.column_name, c.column_name,
        '0300-1234567 or 042-3578123', c.table_name,
        c.column_name, c.column_name, c.column_name);
      GET DIAGNOSTICS flagged = ROW_COUNT;
    ELSE
      flagged := 0;
    END IF;

    -- Rewrite normalisable values canonical; blanks -> NULL when optional.
    IF c.optional THEN
      EXECUTE format(
        'UPDATE %I SET %I = gv_normalize_pk_phone(%I)
         WHERE %I IS NOT NULL AND (gv_normalize_pk_phone(%I) IS NOT NULL OR btrim(%I) = '''')
           AND %I IS DISTINCT FROM gv_normalize_pk_phone(%I)',
        c.table_name, c.column_name, c.column_name,
        c.column_name, c.column_name, c.column_name,
        c.column_name, c.column_name);
    ELSE
      EXECUTE format(
        'UPDATE %I SET %I = gv_normalize_pk_phone(%I)
         WHERE gv_normalize_pk_phone(%I) IS NOT NULL
           AND %I IS DISTINCT FROM gv_normalize_pk_phone(%I)',
        c.table_name, c.column_name, c.column_name,
        c.column_name, c.column_name, c.column_name);
    END IF;
    GET DIAGNOSTICS changed = ROW_COUNT;

    -- Clear 0062 flags for values that now normalise (landlines).
    cleared := 0;
    IF EXISTS (SELECT 1 FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name = 'typed_validation_flags') THEN
      EXECUTE format(
        'DELETE FROM typed_validation_flags f
         WHERE f.table_name = %L AND f.column_name = %L
           AND gv_normalize_pk_phone(f.invalid_value) IS NOT NULL',
        c.table_name, c.column_name);
      GET DIAGNOSTICS cleared = ROW_COUNT;
    END IF;

    IF changed > 0 OR flagged > 0 OR cleared > 0 THEN
      RAISE NOTICE 'phone landline: %.% % normalised, % flagged invalid, % flags cleared',
        c.table_name, c.column_name, changed, flagged, cleared;
    END IF;
  END LOOP;
END $$;
