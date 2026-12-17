-- Separate Opening Balances (OB) and Opening Stock (OS) pages
-- (owner, 17 Dec 2026; plan
-- goldvault-opening-balances-stock-separate-pages-plan.md).
-- Web routes /opening-balances and /opening-stock, each its own
-- grant: opening_balances.<action> / opening_stock.<action>
-- (view/add/edit/delete/restore/print/export/post). Both stay
-- FOUNDATION pages exactly as the combined Openings page was — no
-- package module, no page-registry row, no package widening.
-- Document data and OB/OS dual numbering are untouched.
--
-- Legacy translation (preserve access, grant AND revoke):
--   openings.balance.<action> -> opening_balances.<action>
--   openings.stock.<action>   -> opening_stock.<action>
--   opening_balance.<action>  -> opening_balances.<action>
--   openings.<action>         -> BOTH pages, same action (the
--       combined grant opened both documents: view/manage/post/
--       use/create/add/edit/delete/restore/print/export/return…)
--   openings (bare)           -> opening_balances.view
--                                + opening_stock.view
-- Employee revokes translate FIRST and flip any conflicting grant
-- (revoke wins, as in 0064/0070); grants then fill only where
-- nothing exists, so an existing new-key revoke is never
-- overridden. Legacy rows are deleted after translation.
-- Idempotent: a re-run finds no legacy rows; the Manager/Waqar
-- seeding below is ON CONFLICT-safe (Waqar: see the
-- owner-authorisation note there).

-- (1) Role rights: insert translated keys, then drop legacy rows.
INSERT INTO role_rights (role_id, right_key)
SELECT rr.role_id, k
  FROM role_rights rr
 CROSS JOIN LATERAL unnest(CASE
    WHEN rr.right_key ~ '^openings\.balance\.'
      THEN ARRAY['opening_balances.' || split_part(rr.right_key, '.', 3)]
    WHEN rr.right_key ~ '^openings\.stock\.'
      THEN ARRAY['opening_stock.' || split_part(rr.right_key, '.', 3)]
    WHEN rr.right_key ~ '^opening_balance\.'
      THEN ARRAY['opening_balances.' || split_part(rr.right_key, '.', 2)]
    WHEN rr.right_key = 'openings'
      THEN ARRAY['opening_balances.view', 'opening_stock.view']
    ELSE ARRAY['opening_balances.' || split_part(rr.right_key, '.', 2),
               'opening_stock.' || split_part(rr.right_key, '.', 2)]
  END) AS k
 WHERE rr.right_key ~ '^(openings|opening_balance)(\.|$)'
ON CONFLICT DO NOTHING;

DELETE FROM role_rights WHERE right_key ~ '^(openings|opening_balance)(\.|$)';

-- (2) Employee overrides, revokes first: a translated revoke flips
-- any grant of the new key; the grant pass then cannot override an
-- existing revoke. granted_by is preserved from the legacy row.
INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id, k, 'revoke', er.granted_by
  FROM employee_rights er
 CROSS JOIN LATERAL unnest(CASE
    WHEN er.right_key ~ '^openings\.balance\.'
      THEN ARRAY['opening_balances.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key ~ '^openings\.stock\.'
      THEN ARRAY['opening_stock.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key ~ '^opening_balance\.'
      THEN ARRAY['opening_balances.' || split_part(er.right_key, '.', 2)]
    WHEN er.right_key = 'openings'
      THEN ARRAY['opening_balances.view', 'opening_stock.view']
    ELSE ARRAY['opening_balances.' || split_part(er.right_key, '.', 2),
               'opening_stock.' || split_part(er.right_key, '.', 2)]
  END) AS k
 WHERE er.effect = 'revoke'
   AND er.right_key ~ '^(openings|opening_balance)(\.|$)'
ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'revoke';

INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id, k, 'grant', er.granted_by
  FROM employee_rights er
 CROSS JOIN LATERAL unnest(CASE
    WHEN er.right_key ~ '^openings\.balance\.'
      THEN ARRAY['opening_balances.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key ~ '^openings\.stock\.'
      THEN ARRAY['opening_stock.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key ~ '^opening_balance\.'
      THEN ARRAY['opening_balances.' || split_part(er.right_key, '.', 2)]
    WHEN er.right_key = 'openings'
      THEN ARRAY['opening_balances.view', 'opening_stock.view']
    ELSE ARRAY['opening_balances.' || split_part(er.right_key, '.', 2),
               'opening_stock.' || split_part(er.right_key, '.', 2)]
  END) AS k
 WHERE er.effect = 'grant'
   AND er.right_key ~ '^(openings|opening_balance)(\.|$)'
ON CONFLICT DO NOTHING;

DELETE FROM employee_rights WHERE right_key ~ '^(openings|opening_balance)(\.|$)';

-- (3) Manager (every company + platform template): both pages in
-- full. Individual employee revokes are NOT touched — a revoked
-- opening_balances.*/opening_stock.* action still wins over these
-- role grants (Waqar's owner-authorised grant in step 4 is the one
-- exception). Cashier/Technician held no Openings grant and gain
-- none here.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY[
         'opening_balances.view', 'opening_balances.add',
         'opening_balances.edit', 'opening_balances.delete',
         'opening_balances.restore', 'opening_balances.print',
         'opening_balances.export', 'opening_balances.post',
         'opening_stock.view', 'opening_stock.add',
         'opening_stock.edit', 'opening_stock.delete',
         'opening_stock.restore', 'opening_stock.print',
         'opening_stock.export', 'opening_stock.post']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- (4) Waqar: individual grant of both pages in full.
-- OWNER AUTHORISATION (17 Dec 2026): the owner directed separate
-- OB/OS pages with "access both to Waqar (Manager)". For these
-- exact keys the owner's grant wins: any existing revoke of
-- opening_balances.*/opening_stock.* for a Waqar employee is
-- removed and replaced by the grant (same pattern as 0070/0071).
-- Revokes/grants for every OTHER right are untouched.
DELETE FROM employee_rights er
 USING employees e
 WHERE er.employee_id = e.id
   AND e.full_name ILIKE '%waqar%'
   AND e.deleted_at IS NULL
   AND er.effect = 'revoke'
   AND er.right_key ~ '^(opening_balances|opening_stock)\.';

INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT e.id, k, 'grant', NULL
  FROM employees e,
       unnest(ARRAY[
         'opening_balances.view', 'opening_balances.add',
         'opening_balances.edit', 'opening_balances.delete',
         'opening_balances.restore', 'opening_balances.print',
         'opening_balances.export', 'opening_balances.post',
         'opening_stock.view', 'opening_stock.add',
         'opening_stock.edit', 'opening_stock.delete',
         'opening_stock.restore', 'opening_stock.print',
         'opening_stock.export', 'opening_stock.post']) AS k
 WHERE e.full_name ILIKE '%waqar%'
   AND e.deleted_at IS NULL
ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'grant';
