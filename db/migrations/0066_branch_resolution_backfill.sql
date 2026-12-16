-- GoldVault — central branch resolution backfill (owner bug, 16 Dec 2026).
--
-- A Manager assigned Main Branch in Staff (employee_branches) but with a
-- NULL home branch (employees.branch_id) was refused by Gold Cast and the
-- sibling transaction pages: "Your account is not linked to a branch".
-- The API now resolves the working branch centrally (live home, else
-- primary assigned, else first assigned — auth/branch-resolution.ts);
-- this migration also repairs the stored data so home and assignments
-- agree. Idempotent: a second run changes 0 rows.
--
-- Step 1: home NULL -> the primary assigned live branch of the same
-- company, else the first assigned live branch (name/code order, the
-- same order AuthGuard loads assignments in). Deleted or foreign-company
-- assignment rows never become a home branch.
UPDATE employees e
   SET branch_id = pick.branch_id
  FROM (
    SELECT DISTINCT ON (eb.employee_id) eb.employee_id, eb.branch_id
      FROM employee_branches eb
      JOIN employees e2 ON e2.id = eb.employee_id
      JOIN branches b ON b.id = eb.branch_id
       AND b.company_id = e2.company_id AND b.deleted_at IS NULL
     WHERE e2.branch_id IS NULL AND e2.deleted_at IS NULL
     ORDER BY eb.employee_id, eb.is_primary DESC, b.name ASC, b.code ASC, b.id ASC
  ) pick
 WHERE e.id = pick.employee_id AND e.branch_id IS NULL AND e.deleted_at IS NULL;

-- Step 1b: where the (possibly just-backfilled) home branch is assigned
-- but no assignment is flagged primary, flag the home row primary so
-- home and primary never disagree.
UPDATE employee_branches eb
   SET is_primary = true
  FROM employees e
 WHERE eb.employee_id = e.id AND eb.branch_id = e.branch_id
   AND e.branch_id IS NOT NULL AND e.deleted_at IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM employee_branches p
      WHERE p.employee_id = e.id AND p.is_primary
   );

-- Step 2: still home NULL and no usable assignment, in a company with
-- exactly ONE live branch -> that branch becomes home + primary
-- assignment. Owner accounts and platform (SaaS Admin) accounts are
-- excluded: they are management/platform identities, not branch staff,
-- and a NULL home branch is legitimate for them. Multi-branch companies
-- are left for Company Admin to assign in Staff (the API error now says
-- exactly that instead of dead-ending the user).
WITH single_branch AS (
  SELECT b.company_id, MIN(b.id::text)::uuid AS branch_id
    FROM branches b
   WHERE b.deleted_at IS NULL
   GROUP BY b.company_id
  HAVING COUNT(*) = 1
),
targets AS (
  SELECT e.id AS employee_id, sb.branch_id
    FROM employees e
    JOIN companies c ON c.id = e.company_id AND c.is_platform = false
    JOIN single_branch sb ON sb.company_id = e.company_id
   WHERE e.branch_id IS NULL AND e.deleted_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.role_id
        WHERE er.employee_id = e.id AND r.deleted_at IS NULL
          AND ((r.name = 'Owner' AND r.company_id = e.company_id)
               OR (r.name = 'SaaS Admin' AND r.company_id IS NULL))
     )
),
upd AS (
  UPDATE employees e
     SET branch_id = t.branch_id
    FROM targets t
   WHERE e.id = t.employee_id AND e.branch_id IS NULL
  RETURNING e.id AS employee_id, e.branch_id
)
INSERT INTO employee_branches (employee_id, branch_id, is_primary)
SELECT employee_id, branch_id, true FROM upd
ON CONFLICT (employee_id, branch_id) DO UPDATE SET is_primary = true;
