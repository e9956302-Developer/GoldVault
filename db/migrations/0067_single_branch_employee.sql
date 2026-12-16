-- GoldVault — employee belongs to a single branch (owner ruling,
-- 16 Dec 2026). Staff create/edit now require exactly one branch for
-- branch staff (Owner / Company Admin management accounts may have no
-- branch or one), and the API always resolves the branch from the
-- employee's single branch, refusing a different client-sent branchId.
-- This migration makes the stored data match: employee_branches
-- collapses to at most one row per employee and a unique index keeps
-- it that way. Idempotent: a second run changes 0 rows.
--
-- Keeper choice per employee: the primary assigned branch, else the
-- home-branch assignment row, else the first assigned branch
-- (name/code order, the order AuthGuard loads assignments in). Only
-- live same-company branches can be kept — a deleted or
-- foreign-company assignment row never survives. An employee with no
-- usable assignment but a live same-company home branch keeps the home
-- branch (its assignment row is created). employees.branch_id is set
-- to the keeper, so home and assignment always agree; an employee
-- with no keeper and a deleted/foreign home branch has it cleared
-- (management/platform accounts legitimately have no branch; branch
-- staff are then told to ask Company Admin to assign one in Staff).

-- Report before collapsing: every employee holding more than one
-- branch assignment, with the branches about to be reduced to one.
DO $$
DECLARE
  r record;
  n int;
BEGIN
  SELECT COUNT(*) INTO n FROM (
    SELECT employee_id FROM employee_branches
     GROUP BY employee_id HAVING COUNT(*) > 1
  ) multi;
  RAISE NOTICE '0067 single-branch employee: % employee(s) hold multiple branch assignments and will be collapsed to one', n;
  FOR r IN
    SELECT e.id AS employee_id, e.full_name, e.company_id,
           COUNT(*) AS branch_count,
           string_agg(COALESCE(b.name, eb.branch_id::text)
                      || CASE WHEN eb.is_primary THEN ' (primary)' ELSE '' END,
                      ', ' ORDER BY eb.is_primary DESC, b.name NULLS LAST) AS branches
      FROM employee_branches eb
      JOIN employees e ON e.id = eb.employee_id
      LEFT JOIN branches b ON b.id = eb.branch_id
     GROUP BY e.id, e.full_name, e.company_id
    HAVING COUNT(*) > 1
     ORDER BY e.full_name
  LOOP
    RAISE NOTICE '0067 collapse: employee % (%) company % had % branches: %',
      r.employee_id, r.full_name, r.company_id, r.branch_count, r.branches;
  END LOOP;
END $$;

-- The keeper branch per employee (see header for the choice order).
DROP TABLE IF EXISTS single_branch_keeper;
CREATE TEMP TABLE single_branch_keeper ON COMMIT DROP AS
WITH ranked AS (
  SELECT eb.employee_id, eb.branch_id,
         ROW_NUMBER() OVER (
           PARTITION BY eb.employee_id
           ORDER BY (b.id IS NOT NULL AND eb.is_primary) DESC,
                    (b.id IS NOT NULL AND eb.branch_id = e.branch_id) DESC,
                    (b.id IS NOT NULL) DESC,
                    b.name ASC NULLS LAST, b.code ASC NULLS LAST,
                    eb.branch_id ASC
         ) AS rn,
         (b.id IS NOT NULL) AS usable
    FROM employee_branches eb
    JOIN employees e ON e.id = eb.employee_id
    LEFT JOIN branches b ON b.id = eb.branch_id
     AND b.company_id = e.company_id AND b.deleted_at IS NULL
),
assigned_keeper AS (
  SELECT employee_id, branch_id FROM ranked WHERE rn = 1 AND usable
)
SELECT employee_id, branch_id FROM assigned_keeper
UNION ALL
-- No usable assignment, but a live same-company home branch: the home
-- branch is the single branch (assignment row created below).
SELECT e.id, e.branch_id
  FROM employees e
  JOIN branches b ON b.id = e.branch_id
   AND b.company_id = e.company_id AND b.deleted_at IS NULL
 WHERE NOT EXISTS (
   SELECT 1 FROM assigned_keeper k WHERE k.employee_id = e.id
 );

-- Collapse: every assignment row that is not the keeper goes.
DELETE FROM employee_branches eb
 WHERE NOT EXISTS (
   SELECT 1 FROM single_branch_keeper k
    WHERE k.employee_id = eb.employee_id AND k.branch_id = eb.branch_id
 );

-- The keeper row exists and is primary (created for home-only
-- employees; primary flag set where it was missing).
INSERT INTO employee_branches (employee_id, branch_id, is_primary)
SELECT employee_id, branch_id, true FROM single_branch_keeper
ON CONFLICT (employee_id, branch_id) DO UPDATE SET is_primary = true;

-- Home branch agrees with the single assignment.
UPDATE employees e
   SET branch_id = k.branch_id
  FROM single_branch_keeper k
 WHERE e.id = k.employee_id
   AND e.branch_id IS DISTINCT FROM k.branch_id;

-- No keeper and the stored home branch is deleted or belongs to
-- another company: clear it rather than resolve to a dead branch.
UPDATE employees e
   SET branch_id = NULL
 WHERE e.branch_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM single_branch_keeper k WHERE k.employee_id = e.id
   )
   AND NOT EXISTS (
     SELECT 1 FROM branches b
      WHERE b.id = e.branch_id AND b.company_id = e.company_id
        AND b.deleted_at IS NULL
   );

-- One branch per employee, enforced by the database from here on.
CREATE UNIQUE INDEX IF NOT EXISTS employee_branches_one_branch_per_employee
    ON employee_branches (employee_id);
