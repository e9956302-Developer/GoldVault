-- Product Categories as a separate page/grant (owner, 15 Dec 2026;
-- plan goldvault-products-categories-separate-pages-plan.md).
-- Category writes now require products.categories.<action> instead of
-- products.manage, so defaults preserve existing access exactly:
-- nobody loses categories at deploy; Owner revokes separately after.
-- Idempotent throughout: safe to re-run.

-- (1) Roles that could manage categories before (products.manage)
-- keep full category management under the new grant.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id, 'products.categories.manage'
  FROM role_rights rr
 WHERE rr.right_key = 'products.manage'
ON CONFLICT DO NOTHING;

-- (2) Roles that could only read the category list before (products
-- use/create/view, no manage) keep reading it as the picker grant.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id, 'products.categories.view'
  FROM role_rights rr
 WHERE rr.right_key IN ('products.use', 'products.create', 'products.view')
ON CONFLICT DO NOTHING;

-- (3) Individuals granted products.manage keep category management,
-- unless they already carry a products.categories.manage override
-- (an existing revoke is respected — ON CONFLICT DO NOTHING).
INSERT INTO employee_rights (employee_id, right_key, effect)
SELECT er.employee_id, 'products.categories.manage', 'grant'
  FROM employee_rights er
 WHERE er.right_key = 'products.manage' AND er.effect = 'grant'
ON CONFLICT DO NOTHING;

-- (4) Individuals granted products read access keep the picker read.
INSERT INTO employee_rights (employee_id, right_key, effect)
SELECT er.employee_id, 'products.categories.view', 'grant'
  FROM employee_rights er
 WHERE er.right_key IN ('products.use', 'products.create', 'products.view')
   AND er.effect = 'grant'
ON CONFLICT DO NOTHING;
