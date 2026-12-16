-- Grant Customer Visits to existing Manager/Cashier roles (owner,
-- 16 Dec 2026; plan goldvault-grant-visits-manager-cashier-plan.md).
-- Migration 0049 seeded roles holding legacy *.create rights; a Manager
-- whose rights use the newer action keys (or a customised role) missed
-- it, so Waqar (Manager, Gujrat Jewellers) could not see Customer
-- Visits. Grant by role name across every company (platform templates
-- included, matching seed 0003). Individual employee revokes are not
-- touched and still win over these role grants. Idempotent.

-- Manager: view/add/edit/close/reopen/print/export.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['visits.view','visits.add','visits.edit','visits.close',
                    'visits.reopen','visits.print','visits.export']) AS k
 WHERE lower(r.name) = 'manager'
ON CONFLICT DO NOTHING;

-- Cashier: view/add/close/print.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['visits.view','visits.add','visits.close','visits.print']) AS k
 WHERE lower(r.name) = 'cashier'
ON CONFLICT DO NOTHING;
