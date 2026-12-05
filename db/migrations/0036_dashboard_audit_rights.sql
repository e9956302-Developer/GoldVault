-- Three-part structure (REQ-140, owner 5 Dec 2026): two new rights.
--   dashboard.view — Part 3: an employee sees the branch dashboard only if
--     the Company Admin assigns it. Granted here to every Manager role
--     (platform template + company copies); Owners hold '*'. Cashier /
--     Technician do NOT get it by default — assign per role or per employee.
--   audit.view — Part 2: the Company Admin's deletion/editing logs per
--     branch (the company Audit Log screen). Managers get it alongside.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, v.k
  FROM roles r
 CROSS JOIN (VALUES ('dashboard.view'), ('audit.view')) AS v(k)
 WHERE r.name = 'Manager'
ON CONFLICT DO NOTHING;
