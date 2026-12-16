-- Seed page .view rights where the stronger right already exists
-- (owner, 16 Dec 2026). Waqar (Manager, Gujrat Jewellers) had no
-- Parties in the side menu: Manager/Cashier role templates held
-- parties.manage but not the parties.view page gate. Same class
-- audited app-wide: products.view, products.categories.view,
-- counters.view, openings.view, crm.view, company_admin.view and
-- every transaction page whose role holds <page>.create without
-- <page>.view. The API already implies .view from .manage/.create
-- (rights.ts hasRight), so this widens nothing — it makes the held
-- right explicit for menu/page gates that read literal rights.
-- Individual employee revokes (employee_rights) are not touched and
-- still win over these role grants. Idempotent.

-- Parties page for the counter roles by name (templates + every
-- company's copies), even where a customised role lost the manage.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, 'parties.view'
  FROM roles r
 WHERE lower(r.name) IN ('manager', 'cashier')
ON CONFLICT DO NOTHING;

-- Same class everywhere: any role holding <page>.manage or
-- <page>.create gains <page>.view (nested pages keep their prefix,
-- e.g. products.categories.manage -> products.categories.view,
-- gold_cash.receive.create -> gold_cash.receive.view).
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id,
       regexp_replace(rr.right_key, '\.(manage|create)$', '.view')
  FROM role_rights rr
 WHERE rr.right_key ~ '\.(manage|create)$'
ON CONFLICT DO NOTHING;
