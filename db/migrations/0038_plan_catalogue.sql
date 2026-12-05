-- REQ-148 (owner packages file, 5 Dec 2026; completes REQ-147): the four
-- purchasable plan records. Basic splits into two options at the same
-- price, implemented as two plan records ("Basic — Option 1" bullion &
-- casting / "Basic — Option 2" jewellery retail) sharing limits
-- (1 branch, 5 staff, 2 counters) and differing only in five module rows.
-- Medium and Enterprise keep their prices with the full matrix. Records
-- exist per duration (1 and 12 months) because a plan record carries one
-- duration and one price. Existing subscribers are untouched: their terms
-- live in subscription snapshots, and no company is re-mapped here.
-- The 'products' and 'sharing' registry keys and the counter_limit column
-- come from migration 0037 (REQ-147); this file only writes plan data.

WITH defs(name, duration_months, price, branch_limit, employee_limit, counter_limit, flags) AS (
  VALUES
    ('Basic — Option 1', 1,  2500,  1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Basic — Option 1', 12, 25000, 1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Basic — Option 2', 1,  2500,  1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Basic — Option 2', 12, 25000, 1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Medium',           1,  4000,  3, 20,   4,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":true,"branding":true}'::jsonb),
    ('Medium',           12, 40000, 3, 20,   4,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":true,"branding":true}'::jsonb),
    ('Enterprise',       1,  6000,  10, NULL, NULL, '{"biometric_import":true,"cross_company_sharing":true,"custom_print_templates":true,"branding":true}'::jsonb),
    ('Enterprise',       12, 60000, 10, NULL, NULL, '{"biometric_import":true,"cross_company_sharing":true,"custom_print_templates":true,"branding":true}'::jsonb)
)
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT name, duration_months, price, branch_limit, employee_limit, counter_limit, 14, 7, flags, true
  FROM defs d
 WHERE NOT EXISTS (
   SELECT 1 FROM subscription_plans p WHERE p.name = d.name AND p.duration_months = d.duration_months
 );

WITH defs(name, duration_months, price, branch_limit, employee_limit, counter_limit, flags) AS (
  VALUES
    ('Basic — Option 1', 1,  2500,  1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Basic — Option 1', 12, 25000, 1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Basic — Option 2', 1,  2500,  1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Basic — Option 2', 12, 25000, 1, 5,    2,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":false,"branding":false}'::jsonb),
    ('Medium',           1,  4000,  3, 20,   4,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":true,"branding":true}'::jsonb),
    ('Medium',           12, 40000, 3, 20,   4,    '{"biometric_import":false,"cross_company_sharing":false,"custom_print_templates":true,"branding":true}'::jsonb),
    ('Enterprise',       1,  6000,  10, NULL, NULL, '{"biometric_import":true,"cross_company_sharing":true,"custom_print_templates":true,"branding":true}'::jsonb),
    ('Enterprise',       12, 60000, 10, NULL, NULL, '{"biometric_import":true,"cross_company_sharing":true,"custom_print_templates":true,"branding":true}'::jsonb)
)
UPDATE subscription_plans p
   SET price = d.price, branch_limit = d.branch_limit, employee_limit = d.employee_limit,
       counter_limit = d.counter_limit, feature_flags = d.flags, is_active = true
  FROM defs d
 WHERE p.name = d.name AND p.duration_months = d.duration_months;

-- Module tick-lists, exactly per the owner's matrix. The two Basic options
-- differ ONLY in: gold_cash + gold_cast (Option 1) vs gold_cast_jewellery +
-- jewellery_order + products (Option 2). counter_transfer and expenses are
-- granted to every plan (counter operations baseline; not rows in the
-- owner's matrix). Medium and Enterprise carry the full registry.
DELETE FROM plan_modules
 WHERE plan_id IN (
   SELECT id FROM subscription_plans
    WHERE name IN ('Basic — Option 1', 'Basic — Option 2', 'Medium', 'Enterprise')
      AND duration_months IN (1, 12)
 );

WITH plan_keys(plan_name, module_key) AS (
  VALUES
    -- in every plan
    ('ALL', 'ready_made_sales'), ('ALL', 'old_gold_purchase'), ('ALL', 'jewellery_receive'),
    ('ALL', 'party_accounts'), ('ALL', 'reports'), ('ALL', 'counter_transfer'), ('ALL', 'expenses'),
    -- Basic — Option 1 only (of the two Basics)
    ('Basic — Option 1', 'gold_cash'), ('Basic — Option 1', 'gold_cast'),
    -- Basic — Option 2 only (of the two Basics)
    ('Basic — Option 2', 'gold_cast_jewellery'), ('Basic — Option 2', 'jewellery_order'), ('Basic — Option 2', 'products'),
    -- Medium + Enterprise
    ('ME', 'gold_cash'), ('ME', 'gold_cast'), ('ME', 'gold_cast_jewellery'), ('ME', 'jewellery_order'),
    ('ME', 'products'), ('ME', 'melting_refining'), ('ME', 'gold_conversion'), ('ME', 'stock_conversion'),
    ('ME', 'workshop'), ('ME', 'repair_jobs'), ('ME', 'photos_attachments'), ('ME', 'crm_reminders'),
    ('ME', 'hr_payroll'), ('ME', 'inter_branch_transfer'), ('ME', 'sharing')
)
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, k.module_key
  FROM subscription_plans p
  JOIN plan_keys k
    ON k.plan_name = 'ALL'
    OR k.plan_name = p.name
    OR (k.plan_name = 'ME' AND p.name IN ('Medium', 'Enterprise'))
 WHERE p.name IN ('Basic — Option 1', 'Basic — Option 2', 'Medium', 'Enterprise')
   AND p.duration_months IN (1, 12)
ON CONFLICT DO NOTHING;
