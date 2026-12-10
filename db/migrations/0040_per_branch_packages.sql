-- GoldVault — per-branch subscription packages, Batch 1 (owner plan
-- 10 Dec 2026 + alignments 11 Dec 2026): the BRANCH is the subscription
-- unit. Each branch is billed at its plan's FULL price (no additional-
-- branch price), there is NO branch cap (branch_limit is retired as an
-- enforcement input; the column stays harmless), and per-branch counter
-- caps match the landing page: Basic 1, Medium 2, Enterprise 10.
--
-- This migration: (1) companies.default_plan_id (the plan new branches
-- auto-subscribe to), backfilled from the latest company subscription;
-- (2) counter caps on the seeded catalogue plans + on live subscription
-- snapshots (existing branches immediately enforce the new cap; counters
-- already created above the cap keep working, only new creation blocks);
-- (3) backfill branch_subscriptions for every live branch of a subscribed
-- company that lacks one, copied from the company's latest subscription
-- (and an existing branch subscription's dates/status as template when
-- present) — nothing changes commercially or functionally on day one;
-- grandfathered companies (no company subscription) are untouched;
-- (4) union resync of company_modules / company_pages from live branch
-- snapshots (the owner/company-admin union view).
-- Idempotent: every statement is guarded, safe to re-run.

ALTER TABLE companies ADD COLUMN IF NOT EXISTS default_plan_id uuid REFERENCES subscription_plans(id);

-- (2a) Catalogue counter caps (seed 0004 reasserts the same values at boot).
UPDATE subscription_plans
   SET counter_limit = CASE
         WHEN name LIKE 'Basic%' THEN 1
         WHEN name = 'Medium' THEN 2
         WHEN name = 'Enterprise' THEN 10
       END
 WHERE deleted_at IS NULL
   AND (name LIKE 'Basic%' OR name IN ('Medium', 'Enterprise'));

-- (2b) Live snapshots follow the new caps (branch snapshot is what the
-- counter cap enforces; company snapshot updated too so every reader
-- agrees). Historical/deleted rows keep their recorded terms.
UPDATE branch_subscriptions bs
   SET snapshot = jsonb_set(bs.snapshot, '{counter_limit}', to_jsonb(p.counter_limit))
  FROM subscription_plans p
 WHERE p.id = bs.plan_id
   AND bs.deleted_at IS NULL
   AND p.deleted_at IS NULL
   AND (p.name LIKE 'Basic%' OR p.name IN ('Medium', 'Enterprise'));

UPDATE company_subscriptions cs
   SET snapshot = jsonb_set(cs.snapshot, '{counter_limit}', to_jsonb(p.counter_limit))
  FROM subscription_plans p
 WHERE p.id = cs.plan_id
   AND p.deleted_at IS NULL
   AND (p.name LIKE 'Basic%' OR p.name IN ('Medium', 'Enterprise'));

-- (1) Default plan = plan of the company's latest company subscription.
UPDATE companies c
   SET default_plan_id = (
         SELECT cs.plan_id FROM company_subscriptions cs
          WHERE cs.company_id = c.id AND cs.plan_id IS NOT NULL
          ORDER BY cs.created_at DESC LIMIT 1)
 WHERE c.default_plan_id IS NULL
   AND c.deleted_at IS NULL;

-- (3) Backfill missing branch subscriptions. Template = any existing live
-- branch subscription of the same company (its status/dates are the
-- company's running window); otherwise derive from the company
-- subscription's starts/expires/trial. The unique live-branch index plus
-- the NOT EXISTS guard make re-runs no-ops.
INSERT INTO branch_subscriptions
  (company_id, branch_id, company_subscription_id, plan_id, snapshot, status,
   starts_on, trial_ends_on, current_period_start, current_period_end, grace_ends_on)
SELECT b.company_id, b.id, cs.id, cs.plan_id, cs.snapshot,
       COALESCE(tpl.status,
                CASE WHEN cs.trial_days > 0
                          AND cs.starts_on + cs.trial_days >= CURRENT_DATE
                     THEN 'trialing' ELSE 'active' END),
       COALESCE(tpl.starts_on, cs.starts_on),
       COALESCE(tpl.trial_ends_on,
                CASE WHEN cs.trial_days > 0 THEN cs.starts_on + cs.trial_days END),
       COALESCE(tpl.current_period_start, cs.starts_on),
       COALESCE(tpl.current_period_end, cs.expires_on),
       tpl.grace_ends_on
  FROM branches b
  JOIN LATERAL (
         SELECT * FROM company_subscriptions cs0
          WHERE cs0.company_id = b.company_id
          ORDER BY cs0.created_at DESC LIMIT 1) cs ON true
  LEFT JOIN LATERAL (
         SELECT * FROM branch_subscriptions bs0
          WHERE bs0.company_id = b.company_id AND bs0.deleted_at IS NULL
          ORDER BY bs0.created_at LIMIT 1) tpl ON true
 WHERE b.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM branch_subscriptions bs
                    WHERE bs.branch_id = b.id AND bs.deleted_at IS NULL)
ON CONFLICT DO NOTHING;

-- (4a) company_modules := union of live branch snapshots' modules, for
-- companies that have at least one live branch subscription. Companies
-- without any (grandfathered) keep their grants exactly as they are.
DELETE FROM company_modules cm
 WHERE EXISTS (SELECT 1 FROM branch_subscriptions bs
                WHERE bs.company_id = cm.company_id AND bs.deleted_at IS NULL)
   AND NOT EXISTS (SELECT 1 FROM branch_subscriptions bs
                    WHERE bs.company_id = cm.company_id AND bs.deleted_at IS NULL
                      AND jsonb_typeof(bs.snapshot->'modules') IS DISTINCT FROM 'array');

INSERT INTO company_modules (company_id, module_key)
SELECT DISTINCT bs.company_id, m.module_key
  FROM branch_subscriptions bs
  CROSS JOIN LATERAL jsonb_array_elements_text(bs.snapshot->'modules') AS m(module_key)
  JOIN module_registry r ON r.module_key = m.module_key
 WHERE bs.deleted_at IS NULL
   AND jsonb_typeof(bs.snapshot->'modules') = 'array'
   AND NOT EXISTS (SELECT 1 FROM branch_subscriptions bs2
                    WHERE bs2.company_id = bs.company_id AND bs2.deleted_at IS NULL
                      AND jsonb_typeof(bs2.snapshot->'modules') IS DISTINCT FROM 'array')
ON CONFLICT DO NOTHING;

-- (4b) company_pages := union of live branch snapshots' pages, but ONLY
-- for companies where EVERY live snapshot carries a pages list.
-- Pre-0038 snapshots have no pages; resyncing those would shrink the
-- union, so they keep their existing company_pages (legacy behaviour:
-- no page rows = all pages of granted modules).
DELETE FROM company_pages cp
 WHERE EXISTS (SELECT 1 FROM branch_subscriptions bs
                WHERE bs.company_id = cp.company_id AND bs.deleted_at IS NULL)
   AND NOT EXISTS (SELECT 1 FROM branch_subscriptions bs
                    WHERE bs.company_id = cp.company_id AND bs.deleted_at IS NULL
                      AND jsonb_typeof(bs.snapshot->'pages') IS DISTINCT FROM 'array');

INSERT INTO company_pages (company_id, page_key)
SELECT DISTINCT bs.company_id, pg.page_key
  FROM branch_subscriptions bs
  CROSS JOIN LATERAL jsonb_array_elements_text(bs.snapshot->'pages') AS pg(page_key)
 WHERE bs.deleted_at IS NULL
   AND jsonb_typeof(bs.snapshot->'pages') = 'array'
   AND NOT EXISTS (SELECT 1 FROM branch_subscriptions bs2
                    WHERE bs2.company_id = bs.company_id AND bs2.deleted_at IS NULL
                      AND jsonb_typeof(bs2.snapshot->'pages') IS DISTINCT FROM 'array')
ON CONFLICT DO NOTHING;
