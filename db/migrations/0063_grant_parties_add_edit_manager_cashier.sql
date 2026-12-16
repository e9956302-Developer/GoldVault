-- Manager editing a party failed "Missing right: parties.edit"
-- (owner, 16 Dec 2026): existing Manager/Cashier roles customised
-- onto action keys held parties.view (seeded 0058) but not
-- parties.add/edit, while the Edit button showed. Templates hold
-- parties.manage (implies add/edit in the API) but literal action
-- gates need the explicit keys. Grant add/edit by role name;
-- individual employee revokes are NOT touched and still win.
-- Idempotent.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r, unnest(ARRAY['parties.add', 'parties.edit']) AS k
 WHERE lower(r.name) IN ('manager', 'cashier')
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Same class, masters audit: any role holding <page>.manage already
-- implies every action in the API; make add/edit/delete/restore
-- explicit for literal button/menu gates. No widening.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id,
       regexp_replace(rr.right_key, '\.manage$', '') || '.' || a
  FROM role_rights rr,
       unnest(ARRAY['add', 'edit', 'delete', 'restore']) AS a
 WHERE rr.right_key IN (
   'parties.manage', 'parties.types.manage', 'products.manage',
   'products.categories.manage', 'counters.manage', 'openings.manage'
 )
ON CONFLICT DO NOTHING;

-- Roles holding <page>.create already imply add/edit; explicit too.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id,
       regexp_replace(rr.right_key, '\.create$', '') || '.' || a
  FROM role_rights rr,
       unnest(ARRAY['add', 'edit']) AS a
 WHERE rr.right_key IN (
   'parties.create', 'parties.types.create', 'products.create',
   'products.categories.create', 'counters.create', 'openings.create'
 )
ON CONFLICT DO NOTHING;
