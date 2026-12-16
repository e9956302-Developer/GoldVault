-- Counters missing from the Manager/Waqar side menu (owner,
-- 17 Dec 2026: "i am unable to find it in the submenu" when trying
-- to open a counter session). The menu gate needs a counters.*
-- right and the Counters page/API need counters.view (open also
-- needs assignment or counters.manage). The platform Manager
-- template holds counters.view/manage/verify, but an existing
-- company's customised Manager role can have lost them — the same
-- failure class as Parties view (0058), Party Types (0061) and
-- Customer Visits (0051): grant by role name across every company,
-- platform templates included. Idempotent: safe to re-run.
--
-- Operation-page menu audit (17 Dec 2026): every Masters/
-- Transactions/Workshop/Insights page in the shell menu was checked
-- against the Manager/Cashier templates. Manager holds a right in
-- every operation page's family; Cashier's only gap was Counters
-- (Openings stays Manager-only by design). A Cashier assigned to a
-- counter must be able to open its session, and the page/API gate
-- is counters.view — so Cashier gains view only (open still needs
-- assignment to that counter; create/rename/delete/verify stay
-- Manager). Individual employee revokes are NOT touched except
-- Waqar's counters.* below (owner-authorised).

-- Manager: view + manage (create/rename/delete/assign/open any
-- branch counter) + verify (closed-session verification).
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['counters.view', 'counters.manage',
                    'counters.verify']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Same-class foundation sweep: Openings is the other Masters page
-- seeded only from the template (0058 added .view only where
-- .manage already existed). A customised Manager that lost
-- openings.* loses the page the same way, so seed it by name too.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY['openings.view', 'openings.manage',
                    'openings.post']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Cashier: view only, so an assigned Cashier can reach Counters
-- and open/close their own counter session. No manage/verify.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, 'counters.view'
  FROM roles r
 WHERE lower(r.name) = 'cashier'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Waqar: individual grant of Counters in full.
-- OWNER AUTHORISATION (17 Dec 2026): the owner approved the fix
-- "Counters in Waqar submenu" — grant Waqar counters
-- view/manage/open on his behalf. For these exact keys the owner's
-- grant wins: any existing revoke of counters.* for a Waqar
-- employee is removed and replaced by the grant (same pattern as
-- the Sales/Stock Items grant in 0070). Revokes/grants for every
-- OTHER right are untouched.
DELETE FROM employee_rights er
 USING employees e
 WHERE er.employee_id = e.id
   AND e.full_name ILIKE '%waqar%'
   AND e.deleted_at IS NULL
   AND er.effect = 'revoke'
   AND er.right_key ~ '^counters\.';

INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT e.id, k, 'grant', NULL
  FROM employees e,
       unnest(ARRAY['counters.view', 'counters.manage',
                    'counters.verify']) AS k
 WHERE e.full_name ILIKE '%waqar%'
   AND e.deleted_at IS NULL
ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'grant';
