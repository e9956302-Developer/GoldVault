-- Separate Stock Items (Tags) and Sales pages (owner, 17 Dec 2026;
-- plan goldvault-stock-items-sales-separate-pages-plan.md).
-- Page keys (ready_made_sales.counter / ready_made_sales.stock_items)
-- and the package module (ready_made_sales) are UNCHANGED — no
-- package widening. Rights split: Sales page = sales.<action>,
-- Stock Items page = stock_items.<action>.
--
-- Legacy translation (preserve access, grant AND revoke):
--   ready_made_sales.counter.<action>     -> sales.<action>
--   ready_made_sales.stock_items.<action> -> stock_items.<action>
--   ready_made_sales.tag (any spelling)   -> stock_items.add + stock_items.view
--   ready_made_sales.create               -> sales.create + stock_items.add
--       (a combined-create holder could both sell and tag/delete/
--        restore tags, so both pages keep that reach)
--   ready_made_sales.return/post/approve_discount/approve
--                                         -> sales.<action> only
--   ready_made_sales.view/add/edit/delete/restore/print/export/
--   manage/use                            -> BOTH pages, same action
--   ready_made_sales (bare)               -> sales.view + stock_items.view
--   any other combined verb               -> sales.<verb> (canonical)
-- Employee revokes translate FIRST and flip any conflicting grant
-- (revoke wins, as in 0064); grants then fill only where nothing
-- exists, so an existing new-key revoke is never overridden.
-- Legacy rows are deleted after translation. Idempotent: a re-run
-- finds no legacy rows; the Manager/Cashier/Waqar seeding below is
-- ON CONFLICT-safe (Waqar: see the owner-authorisation note there).

-- (0) Module display name follows the two pages (key unchanged).
UPDATE module_registry SET display_name = 'Sales & Stock Items'
 WHERE module_key = 'ready_made_sales';

-- (1) Cashier stock eligibility, captured BEFORE legacy rows go:
-- a Cashier role that held tagged-stock access (tag/create/view, any
-- combined page action, or any stock_items page key) keeps
-- stock_items.view. No widening beyond view for Cashier stock (step
-- 5 strips the rest); a Cashier with no such legacy right gains
-- nothing here.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, 'stock_items.view'
  FROM roles r
 WHERE lower(r.name) = 'cashier'
   AND r.deleted_at IS NULL
   AND EXISTS (
     SELECT 1 FROM role_rights rr
      WHERE rr.role_id = r.id
        AND (rr.right_key IN (
               'ready_made_sales.tag', 'ready_made_sales.create',
               'ready_made_sales.view', 'ready_made_sales.add',
               'ready_made_sales.edit', 'ready_made_sales.delete',
               'ready_made_sales.restore', 'ready_made_sales.print',
               'ready_made_sales.export', 'ready_made_sales.manage',
               'ready_made_sales.use')
             OR rr.right_key ~ '^ready_made_sales\.stock_items\.'))
ON CONFLICT DO NOTHING;

-- (2) Role rights: insert translated keys, then drop legacy rows.
INSERT INTO role_rights (role_id, right_key)
SELECT rr.role_id, k
  FROM role_rights rr
 CROSS JOIN LATERAL unnest(CASE
    WHEN rr.right_key IN ('ready_made_sales.tag',
                          'ready_made_sales.counter.tag',
                          'ready_made_sales.stock_items.tag')
      THEN ARRAY['stock_items.add', 'stock_items.view']
    WHEN rr.right_key ~ '^ready_made_sales\.counter\.'
      THEN ARRAY['sales.' || split_part(rr.right_key, '.', 3)]
    WHEN rr.right_key ~ '^ready_made_sales\.stock_items\.'
      THEN ARRAY['stock_items.' || split_part(rr.right_key, '.', 3)]
    WHEN rr.right_key = 'ready_made_sales.create'
      THEN ARRAY['sales.create', 'stock_items.add']
    WHEN rr.right_key IN ('ready_made_sales.return', 'ready_made_sales.post',
                          'ready_made_sales.approve_discount', 'ready_made_sales.approve')
      THEN ARRAY['sales.' || split_part(rr.right_key, '.', 2)]
    WHEN rr.right_key ~ '^ready_made_sales\.(view|add|edit|delete|restore|print|export|manage|use)$'
      THEN ARRAY['sales.' || split_part(rr.right_key, '.', 2),
                 'stock_items.' || split_part(rr.right_key, '.', 2)]
    WHEN rr.right_key = 'ready_made_sales'
      THEN ARRAY['sales.view', 'stock_items.view']
    ELSE ARRAY['sales.' || split_part(rr.right_key, '.', 2)]
  END) AS k
 WHERE rr.right_key ~ '^ready_made_sales(\.|$)'
ON CONFLICT DO NOTHING;

DELETE FROM role_rights WHERE right_key ~ '^ready_made_sales(\.|$)';

-- (3) Employee overrides, revokes first: a translated revoke flips
-- any grant of the new key; the grant pass then cannot override an
-- existing revoke. granted_by is preserved from the legacy row.
INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id, k, 'revoke', er.granted_by
  FROM employee_rights er
 CROSS JOIN LATERAL unnest(CASE
    WHEN er.right_key IN ('ready_made_sales.tag',
                          'ready_made_sales.counter.tag',
                          'ready_made_sales.stock_items.tag')
      THEN ARRAY['stock_items.add', 'stock_items.view']
    WHEN er.right_key ~ '^ready_made_sales\.counter\.'
      THEN ARRAY['sales.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key ~ '^ready_made_sales\.stock_items\.'
      THEN ARRAY['stock_items.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key = 'ready_made_sales.create'
      THEN ARRAY['sales.create', 'stock_items.add']
    WHEN er.right_key IN ('ready_made_sales.return', 'ready_made_sales.post',
                          'ready_made_sales.approve_discount', 'ready_made_sales.approve')
      THEN ARRAY['sales.' || split_part(er.right_key, '.', 2)]
    WHEN er.right_key ~ '^ready_made_sales\.(view|add|edit|delete|restore|print|export|manage|use)$'
      THEN ARRAY['sales.' || split_part(er.right_key, '.', 2),
                 'stock_items.' || split_part(er.right_key, '.', 2)]
    WHEN er.right_key = 'ready_made_sales'
      THEN ARRAY['sales.view', 'stock_items.view']
    ELSE ARRAY['sales.' || split_part(er.right_key, '.', 2)]
  END) AS k
 WHERE er.effect = 'revoke'
   AND er.right_key ~ '^ready_made_sales(\.|$)'
ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'revoke';

INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id, k, 'grant', er.granted_by
  FROM employee_rights er
 CROSS JOIN LATERAL unnest(CASE
    WHEN er.right_key IN ('ready_made_sales.tag',
                          'ready_made_sales.counter.tag',
                          'ready_made_sales.stock_items.tag')
      THEN ARRAY['stock_items.add', 'stock_items.view']
    WHEN er.right_key ~ '^ready_made_sales\.counter\.'
      THEN ARRAY['sales.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key ~ '^ready_made_sales\.stock_items\.'
      THEN ARRAY['stock_items.' || split_part(er.right_key, '.', 3)]
    WHEN er.right_key = 'ready_made_sales.create'
      THEN ARRAY['sales.create', 'stock_items.add']
    WHEN er.right_key IN ('ready_made_sales.return', 'ready_made_sales.post',
                          'ready_made_sales.approve_discount', 'ready_made_sales.approve')
      THEN ARRAY['sales.' || split_part(er.right_key, '.', 2)]
    WHEN er.right_key ~ '^ready_made_sales\.(view|add|edit|delete|restore|print|export|manage|use)$'
      THEN ARRAY['sales.' || split_part(er.right_key, '.', 2),
                 'stock_items.' || split_part(er.right_key, '.', 2)]
    WHEN er.right_key = 'ready_made_sales'
      THEN ARRAY['sales.view', 'stock_items.view']
    ELSE ARRAY['sales.' || split_part(er.right_key, '.', 2)]
  END) AS k
 WHERE er.effect = 'grant'
   AND er.right_key ~ '^ready_made_sales(\.|$)'
ON CONFLICT DO NOTHING;

DELETE FROM employee_rights WHERE right_key ~ '^ready_made_sales(\.|$)';

-- (4) Manager (every company + platform template): both pages in
-- full. Individual employee revokes are NOT touched — a revoked
-- sales.*/stock_items.* action still wins over these role grants
-- (Waqar's owner-authorised grant in step 6 is the one exception).
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY[
         'sales.view', 'sales.add', 'sales.edit', 'sales.delete',
         'sales.restore', 'sales.print', 'sales.export', 'sales.return',
         'sales.post', 'sales.create', 'sales.approve_discount',
         'stock_items.view', 'stock_items.add', 'stock_items.edit',
         'stock_items.delete', 'stock_items.restore',
         'stock_items.print', 'stock_items.export']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- (5) Cashier: Sales exactly as translated from the combined grant
-- (template before: create + post); Stock Items view only. Strip
-- every other stock_items.* role right the translation produced
-- (tag/create holders previously could tag — the owner plan moves
-- tagging to the Stock Items grant, which Cashier holds view-only).
-- Individual employee grants/revokes are not touched here.
DELETE FROM role_rights rr
 USING roles r
 WHERE rr.role_id = r.id
   AND lower(r.name) = 'cashier'
   AND r.deleted_at IS NULL
   AND rr.right_key ~ '^stock_items\.'
   AND rr.right_key <> 'stock_items.view';

-- Platform Cashier template alignment (new companies start from the
-- template): sales.create/post + stock_items.view, matching seed
-- 0003. Company Cashier roles keep exactly what translation gave
-- them — nothing is forced back onto a customised company role.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['sales.create', 'sales.post', 'stock_items.view']) AS k
 WHERE r.company_id IS NULL
   AND lower(r.name) = 'cashier'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- (6) Waqar: individual grant of both pages in full.
-- OWNER AUTHORISATION (17 Dec 2026): the owner explicitly directed
-- "grant Waqar" both pages, on Waqar's behalf. For these exact keys
-- the owner's grant wins: any existing revoke of sales.*/stock_items.*
-- for a Waqar employee is removed and replaced by the grant.
-- Revokes/grants for every OTHER right are untouched.
DELETE FROM employee_rights er
 USING employees e
 WHERE er.employee_id = e.id
   AND e.full_name ILIKE '%waqar%'
   AND e.deleted_at IS NULL
   AND er.effect = 'revoke'
   AND er.right_key ~ '^(sales|stock_items)\.';

INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT e.id, k, 'grant', NULL
  FROM employees e,
       unnest(ARRAY[
         'sales.view', 'sales.add', 'sales.edit', 'sales.delete',
         'sales.restore', 'sales.print', 'sales.export', 'sales.return',
         'sales.post', 'sales.create', 'sales.approve_discount',
         'stock_items.view', 'stock_items.add', 'stock_items.edit',
         'stock_items.delete', 'stock_items.restore',
         'stock_items.print', 'stock_items.export']) AS k
 WHERE e.full_name ILIKE '%waqar%'
   AND e.deleted_at IS NULL
ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'grant';
