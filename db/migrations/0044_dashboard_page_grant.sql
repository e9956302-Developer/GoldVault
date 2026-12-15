-- Dashboard as a separate grantable page (owner, 15 Dec 2026;
-- plan goldvault-dashboard-page-and-empty-menu-sections-plan.md).
-- Dashboard becomes a proper page-registry entry (page_key 'dashboard',
-- right dashboard.view) so Owner can grant/revoke it per role and per
-- person like any other page. It stays in EVERY plan/package — package
-- availability is unchanged; only grantability becomes explicit.
-- Idempotent throughout: safe to re-run.

-- (1) Registry row (seed 0001 carries the same row for fresh installs).
INSERT INTO module_registry (module_key, display_name, sort_order) VALUES
  ('dashboard', 'Dashboard', 5)
ON CONFLICT (module_key) DO NOTHING;

-- (2) Every plan grants it, module-level and page-level.
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, 'dashboard' FROM subscription_plans p
ON CONFLICT DO NOTHING;
INSERT INTO plan_pages (plan_id, page_key)
SELECT p.id, 'dashboard' FROM subscription_plans p
ON CONFLICT DO NOTHING;

-- (3) Every company holds it, module-level and page-level.
INSERT INTO company_modules (company_id, module_key)
SELECT c.id, 'dashboard' FROM companies c
ON CONFLICT DO NOTHING;
INSERT INTO company_pages (company_id, page_key)
SELECT c.id, 'dashboard' FROM companies c
ON CONFLICT DO NOTHING;

-- (4) Live subscription snapshots follow: append 'dashboard' to the
-- modules/pages arrays where they exist and lack it, so branch-staff
-- package resolution sees the same grant as the union rows above.
UPDATE branch_subscriptions
   SET snapshot = jsonb_set(snapshot, '{modules}', (snapshot->'modules') || '"dashboard"'::jsonb)
 WHERE jsonb_typeof(snapshot->'modules') = 'array'
   AND NOT (snapshot->'modules' @> '"dashboard"'::jsonb);
UPDATE branch_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}', (snapshot->'pages') || '"dashboard"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND NOT (snapshot->'pages' @> '"dashboard"'::jsonb);
UPDATE company_subscriptions
   SET snapshot = jsonb_set(snapshot, '{modules}', (snapshot->'modules') || '"dashboard"'::jsonb)
 WHERE jsonb_typeof(snapshot->'modules') = 'array'
   AND NOT (snapshot->'modules' @> '"dashboard"'::jsonb);
UPDATE company_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}', (snapshot->'pages') || '"dashboard"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND NOT (snapshot->'pages' @> '"dashboard"'::jsonb);

-- (5) Legacy keep: dashboard.view alone now decides (company_admin.*
-- no longer substitutes), so seed it wherever company_admin.manage
-- already implied Dashboard — nobody loses it at deploy; Owner then
-- revokes where wanted. Manager roles already hold it (migration
-- 0036); Owner '*' holds it as a management right.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id, 'dashboard.view'
  FROM role_rights rr
 WHERE rr.right_key = 'company_admin.manage'
ON CONFLICT DO NOTHING;

-- Individuals granted company_admin.manage keep Dashboard too, unless
-- they already carry a dashboard.view override (an existing revoke is
-- respected — ON CONFLICT DO NOTHING leaves it untouched).
INSERT INTO employee_rights (employee_id, right_key, effect)
SELECT er.employee_id, 'dashboard.view', 'grant'
  FROM employee_rights er
 WHERE er.right_key = 'company_admin.manage' AND er.effect = 'grant'
ON CONFLICT DO NOTHING;
