-- Gold/Cash Receive and Gold/Cash Payment as separate pages/grants
-- (owner, 16 Dec 2026; plan
-- goldvault-gold-cash-receive-payment-separate-pages-plan.md).
-- One module (gold_cash) now has two registry pages:
-- gold_cash.receive / gold_cash.payment. Direction rights are
-- gold_cash.<kind>.<action>, enforced in GoldCashService per document.
-- Existing holders keep BOTH directions exactly: nobody loses access
-- at deploy; Owner revokes a direction separately after.
-- Idempotent throughout: safe to re-run.

-- (1) Module display name (pages carry the direction names now).
UPDATE module_registry SET display_name = 'Gold/Cash'
 WHERE module_key = 'gold_cash';

-- (2) Package page grants: a plan/company that had the combined page
-- gets both direction pages; the combined key is retired.
INSERT INTO plan_pages (plan_id, page_key)
SELECT pp.plan_id, k FROM plan_pages pp,
       unnest(ARRAY['gold_cash.receive', 'gold_cash.payment']) AS k
 WHERE pp.page_key = 'gold_cash'
ON CONFLICT DO NOTHING;
DELETE FROM plan_pages WHERE page_key = 'gold_cash';

INSERT INTO company_pages (company_id, page_key)
SELECT cp.company_id, k FROM company_pages cp,
       unnest(ARRAY['gold_cash.receive', 'gold_cash.payment']) AS k
 WHERE cp.page_key = 'gold_cash'
ON CONFLICT DO NOTHING;
DELETE FROM company_pages WHERE page_key = 'gold_cash';

-- (3) Branch/company subscription snapshots: replace the combined
-- page key with both direction keys wherever it was granted.
UPDATE branch_subscriptions bs
   SET snapshot = jsonb_set(bs.snapshot, '{pages}',
         (SELECT COALESCE(jsonb_agg(DISTINCT v), '[]'::jsonb)
            FROM (SELECT jsonb_array_elements_text(bs.snapshot->'pages') AS v
                  UNION SELECT 'gold_cash.receive'
                  UNION SELECT 'gold_cash.payment') s
           WHERE v <> 'gold_cash'))
 WHERE jsonb_typeof(bs.snapshot->'pages') = 'array'
   AND bs.snapshot->'pages' @> '"gold_cash"'::jsonb;

UPDATE company_subscriptions cs
   SET snapshot = jsonb_set(cs.snapshot, '{pages}',
         (SELECT COALESCE(jsonb_agg(DISTINCT v), '[]'::jsonb)
            FROM (SELECT jsonb_array_elements_text(cs.snapshot->'pages') AS v
                  UNION SELECT 'gold_cash.receive'
                  UNION SELECT 'gold_cash.payment') s
           WHERE v <> 'gold_cash'))
 WHERE jsonb_typeof(cs.snapshot->'pages') = 'array'
   AND cs.snapshot->'pages' @> '"gold_cash"'::jsonb;

-- (4) Role rights: every legacy combined right gold_cash.<suffix>
-- (create/post/return/use/manage/view/add/edit/delete/print/restore/
-- approve/export) is copied to both directions with the same suffix.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id, 'gold_cash.' || d || '.' || split_part(rr.right_key, '.', 2)
  FROM role_rights rr,
       unnest(ARRAY['receive', 'payment']) AS d
 WHERE rr.right_key LIKE 'gold_cash.%'
   AND rr.right_key NOT LIKE 'gold_cash.receive.%'
   AND rr.right_key NOT LIKE 'gold_cash.payment.%'
   AND split_part(rr.right_key, '.', 3) = ''
ON CONFLICT DO NOTHING;

-- (5) Individual overrides: grants AND revokes on the combined right
-- carry to both directions (an existing direction override wins —
-- ON CONFLICT DO NOTHING respects it).
INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id, 'gold_cash.' || d || '.' || split_part(er.right_key, '.', 2),
       er.effect, er.granted_by
  FROM employee_rights er,
       unnest(ARRAY['receive', 'payment']) AS d
 WHERE er.right_key LIKE 'gold_cash.%'
   AND er.right_key NOT LIKE 'gold_cash.receive.%'
   AND er.right_key NOT LIKE 'gold_cash.payment.%'
   AND split_part(er.right_key, '.', 3) = ''
ON CONFLICT DO NOTHING;

-- (6) Existing combined favourite pin becomes the Receive pin (the
-- API also resolves the legacy href; this keeps stored rows current).
-- Skipped where a live Receive pin already exists for the account.
UPDATE employee_favourites f
   SET href = '/gold-cash/receive', updated_at = now()
 WHERE f.href = '/gold-cash' AND f.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM employee_favourites g
                    WHERE g.employee_id = f.employee_id
                      AND g.href = '/gold-cash/receive'
                      AND g.deleted_at IS NULL);
