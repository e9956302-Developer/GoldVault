-- GoldVault — Cast Calculator (owner plan, 1 Jan 2027).
--
-- A caster's working calculation: use ALL available gold (one or
-- many purities) to reach a target final weight at a target purity;
-- the record stores how much pure gold and how much impurity must
-- be added, or why it is not possible at that weight and the
-- nearest reachable option. It posts NOTHING — no Gold Cast
-- document, party balance, stock, counter session or document
-- number is touched; the actual cast still goes through Gold Cast.
--
-- Access: cast_calculator.view/add/edit/delete/restore/print/export
-- inside the existing gold_cast package module (no separate package
-- or price; RIGHT_MODULE maps the family to gold_cast). Owner
-- (management-only) and SaaS Admin are refused at the API.
-- Seeding below: Manager (every company + platform template) holds
-- all seven rights; existing roles/employees already holding Gold
-- Cast rights receive view/add/print so the page is findable at
-- deploy. Individual revokes are never touched: role grants sit
-- under them (revoke wins) and individual grants use
-- ON CONFLICT DO NOTHING, so an existing cast_calculator.* revoke
-- row is preserved exactly.
--
-- Idempotent: CREATE TABLE/INDEX IF NOT EXISTS, policy creation
-- guarded, every grant ON CONFLICT-safe. Safe to re-run.

CREATE TABLE IF NOT EXISTS cast_calculations (
    id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id               uuid NOT NULL REFERENCES companies(id),
    branch_id                uuid NOT NULL REFERENCES branches(id),
    employee_id              uuid NOT NULL REFERENCES employees(id),  -- creator
    note                     text,
    target_weight            numeric(16,3) NOT NULL CHECK (target_weight > 0),
    target_purity_mode       text NOT NULL
                             CHECK (target_purity_mode IN ('carat','points','impurity')),
    target_purity            numeric(10,3) NOT NULL CHECK (target_purity >= 0),
    target_carat             numeric(10,3) NOT NULL,
    target_points            numeric(10,3) NOT NULL,
    target_impurity_points   numeric(10,3) NOT NULL,
    available_weight         numeric(16,3) NOT NULL,
    pure_available           numeric(16,3) NOT NULL,
    remaining_weight         numeric(16,3) NOT NULL,  -- signed: negative when available exceeds target
    pure_to_add              numeric(16,3) NOT NULL,  -- algebraic: negative when too pure
    impurity_to_add          numeric(16,3) NOT NULL,  -- algebraic: negative when too impure
    status                   text NOT NULL CHECK (status IN ('possible','not_possible')),
    reason                   text
                             CHECK (reason IN ('too_impure','too_pure','available_exceeds_target')),
    shortage                 numeric(16,3) NOT NULL DEFAULT 0,
    excess_pure              numeric(16,3) NOT NULL DEFAULT 0,
    excess_weight            numeric(16,3) NOT NULL DEFAULT 0,
    highest_reachable_carat  numeric(10,3) NOT NULL,
    highest_reachable_points numeric(10,3) NOT NULL,
    minimum_final_weight     numeric(16,3),           -- NULL: unreachable by addition alone
    minimum_addition         numeric(16,3),
    minimum_addition_kind    text CHECK (minimum_addition_kind IN ('pure','impurity')),
    final_weight             numeric(16,3) NOT NULL,
    final_pure               numeric(16,3) NOT NULL,
    final_carat              numeric(10,3) NOT NULL,
    final_points             numeric(10,3) NOT NULL,
    created_at               timestamptz NOT NULL DEFAULT now(),
    updated_at               timestamptz NOT NULL DEFAULT now(),
    deleted_at               timestamptz,
    deleted_by               uuid REFERENCES employees(id),
    delete_reason            text,
    CONSTRAINT cast_calculations_reason_matches_status
        CHECK ((status = 'possible') = (reason IS NULL))
);
CREATE INDEX IF NOT EXISTS cast_calculations_company_branch_idx
    ON cast_calculations (company_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cast_calculations_company_employee_idx
    ON cast_calculations (company_id, employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cast_calculations_company_status_idx
    ON cast_calculations (company_id, branch_id, status, created_at DESC);
ALTER TABLE cast_calculations ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON cast_calculations
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS cast_calculation_lines (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id      uuid NOT NULL REFERENCES companies(id),
    calculation_id  uuid NOT NULL REFERENCES cast_calculations(id),
    line_no         int NOT NULL CHECK (line_no > 0),
    weight          numeric(16,3) NOT NULL CHECK (weight > 0),
    purity_mode     text NOT NULL
                    CHECK (purity_mode IN ('carat','points','impurity')),
    purity          numeric(10,3) NOT NULL CHECK (purity >= 0),
    carat           numeric(10,3) NOT NULL,
    points          numeric(10,3) NOT NULL,
    impurity_points numeric(10,3) NOT NULL,
    pure_gold       numeric(16,3) NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (calculation_id, line_no)
);
CREATE INDEX IF NOT EXISTS cast_calculation_lines_company_calc_idx
    ON cast_calculation_lines (company_id, calculation_id, line_no);
ALTER TABLE cast_calculation_lines ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON cast_calculation_lines
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Manager (every company + platform template): all seven rights,
-- matching seed 0003 for new companies. Individual revokes still
-- win over these role grants.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY[
         'cast_calculator.view', 'cast_calculator.add',
         'cast_calculator.edit', 'cast_calculator.delete',
         'cast_calculator.restore', 'cast_calculator.print',
         'cast_calculator.export']) AS k
 WHERE lower(r.name) = 'manager'
   AND r.deleted_at IS NULL
ON CONFLICT DO NOTHING;

-- Existing roles already holding any Gold Cast right (Owner and
-- SaaS Admin roles excluded — the page is refused to both):
-- view/add/print, so the calculator is findable immediately.
-- Edit/delete/restore/export stay with Manager seeding above and
-- can be granted individually.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k
  FROM roles r,
       unnest(ARRAY[
         'cast_calculator.view', 'cast_calculator.add',
         'cast_calculator.print']) AS k
 WHERE r.deleted_at IS NULL
   AND lower(r.name) NOT IN ('owner', 'saas admin')
   AND EXISTS (
     SELECT 1 FROM role_rights rr
      WHERE rr.role_id = r.id
        AND rr.right_key LIKE 'gold_cast.%')
ON CONFLICT DO NOTHING;

-- Existing employees individually granted any Gold Cast right
-- (and not individually revoked for that same key) receive
-- view/add/print individually. ON CONFLICT DO NOTHING preserves
-- any existing cast_calculator.* grant or revoke row untouched.
INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT e.id, k, 'grant', NULL
  FROM employees e,
       unnest(ARRAY[
         'cast_calculator.view', 'cast_calculator.add',
         'cast_calculator.print']) AS k
 WHERE e.deleted_at IS NULL
   AND EXISTS (
     SELECT 1 FROM employee_rights g
      WHERE g.employee_id = e.id
        AND g.effect = 'grant'
        AND g.right_key LIKE 'gold_cast.%'
        AND NOT EXISTS (
          SELECT 1 FROM employee_rights rv
           WHERE rv.employee_id = e.id
             AND rv.effect = 'revoke'
             AND rv.right_key = g.right_key))
   AND NOT EXISTS (
     SELECT 1 FROM employee_roles er
       JOIN roles r ON r.id = er.role_id
      WHERE er.employee_id = e.id
        AND lower(r.name) IN ('owner', 'saas admin'))
ON CONFLICT DO NOTHING;

-- Package page grants: a plan/company holding the Gold Cast page also
-- holds the Cast Calculator page (same Gold Cast module, so package
-- availability is unchanged — cast_calculator.* rights decide use).
INSERT INTO plan_pages (plan_id, page_key)
SELECT pp.plan_id, 'gold_cast.cast_calculator'
  FROM plan_pages pp
 WHERE pp.page_key = 'gold_cast'
ON CONFLICT DO NOTHING;

INSERT INTO company_pages (company_id, page_key)
SELECT cp.company_id, 'gold_cast.cast_calculator'
  FROM company_pages cp
 WHERE cp.page_key = 'gold_cast'
ON CONFLICT DO NOTHING;

UPDATE branch_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}',
         (snapshot->'pages') || '"gold_cast.cast_calculator"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND snapshot->'pages' @> '"gold_cast"'::jsonb
   AND NOT (snapshot->'pages' @> '"gold_cast.cast_calculator"'::jsonb);

UPDATE company_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}',
         (snapshot->'pages') || '"gold_cast.cast_calculator"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND snapshot->'pages' @> '"gold_cast"'::jsonb
   AND NOT (snapshot->'pages' @> '"gold_cast.cast_calculator"'::jsonb);
