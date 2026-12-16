-- Grant Party Types to existing Manager/Cashier roles (owner,
-- 16 Dec 2026). Migration 0059 seeded only roles holding the legacy
-- parties.manage literal; a Manager whose rights use the newer
-- action keys (parties.add/edit/...) or a customised role missed it,
-- so Party Types never appeared in the Manager side menu (the menu
-- gate needs a parties.types.* right). Same failure class as
-- Customer Visits (0051) and Parties view (0058): grant by role
-- name across every company, platform templates included.
-- Individual employee grants/revokes are NOT touched: an existing
-- parties.types.* revoke still wins over these role grants.
-- Idempotent: safe to re-run.

-- Manager: view + manage (manage implies add/edit/delete/restore).
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['parties.types.view', 'parties.types.manage']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Cashier: view only (counter lookup; type management stays with
-- Manager/Owner). Existing company Cashier roles that already hold
-- parties.types.manage keep it — only the platform template is
-- aligned to view-only below, so new companies start view-only and
-- no live company's access is silently cut.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, 'parties.types.view'
  FROM roles r
 WHERE lower(r.name) = 'cashier'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

DELETE FROM role_rights rr
 USING roles r
 WHERE rr.role_id = r.id
   AND r.company_id IS NULL
   AND lower(r.name) = 'cashier'
   AND rr.right_key = 'parties.types.manage';

-- Same-class sweep: Product Categories is the other separate
-- master page seeded from a legacy literal (0045, from
-- products.manage). A customised Manager on action keys could miss
-- it the same way, so seed Manager by name here too. Cashier holds
-- no Products rights in the template and gains none here.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['products.categories.view',
                    'products.categories.manage']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;
