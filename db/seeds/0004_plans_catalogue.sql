-- Prices owner 26 Dec 2026: Basic 3000/mo 33000/yr, Medium 4500/49500, Enterprise 6500/71500 (yearly = 1 month free).
-- REQ-147 (owner package update, 5 Dec 2026; source: the owner's
-- spreadsheet, docs/reference/packages-owner-2026-12-05.xlsx): the four
-- purchasable plans. Basic comes in two options at the same price,
-- implemented as two separate plan records so the package machinery
-- (module grants, caps, subscription gate) works unchanged. Each name
-- exists at the two publicly priced durations: monthly (1) and yearly
-- (12). Existing companies keep their current plan and snapshot — this
-- seed only maintains the catalogue records (matched by name +
-- duration); it never touches a subscription.
--
-- Module sets (single registry):
--   common to all four: dashboard (separate grantable page, in every
--     package — owner 15 Dec 2026), ready_made_sales, old_gold_purchase,
--     jewellery_receive, party_accounts, reports, expenses,
--     counter_transfer (counters themselves are baseline in every plan)
--   Basic Option 1 adds: gold_cash, gold_cast, products
--   Basic Option 2 adds: gold_cash, gold_cast_jewellery, jewellery_order,
--     products (owner corrections 5 Dec 2026: Gold/Cash is in BOTH Basic
--     options and Products is in ALL four plans — the options differ only
--     in Gold Cast vs Gold Cast Jewellery + Jewellery Order)
--   Medium / Enterprise: the full registry
-- Feature flags (REQ-148 adds custom_print_templates + branding to the
-- REQ-147 pair): Basic both options all false; Medium adds
-- custom_print_templates + branding; Enterprise all true.

-- ---------- Basic — Option 1 (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 1', 1, 3000, 1, 5, 1, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 1' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 3000, branch_limit = 1, employee_limit = 5, counter_limit = 1, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 1' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 1', 12, 30000, 1, 5, 1, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 1' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 30000, branch_limit = 1, employee_limit = 5, counter_limit = 1, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 1' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Basic — Option 1' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, k FROM subscription_plans p, unnest(ARRAY[
  'dashboard','visits','ready_made_sales','old_gold_purchase','jewellery_receive','party_accounts','reports','expenses','counter_transfer',
  'gold_cash','gold_cast','products'
]) AS k WHERE p.name = 'Basic — Option 1' AND p.deleted_at IS NULL;

-- ---------- Basic — Option 2 (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 2', 1, 3000, 1, 5, 1, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 2' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 3000, branch_limit = 1, employee_limit = 5, counter_limit = 1, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 2' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 2', 12, 30000, 1, 5, 1, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 2' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 30000, branch_limit = 1, employee_limit = 5, counter_limit = 1, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 2' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Basic — Option 2' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, k FROM subscription_plans p, unnest(ARRAY[
  'dashboard','visits','ready_made_sales','old_gold_purchase','jewellery_receive','party_accounts','reports','expenses','counter_transfer',
  'gold_cash','gold_cast_jewellery','jewellery_order','products'
]) AS k WHERE p.name = 'Basic — Option 2' AND p.deleted_at IS NULL;

-- ---------- Medium (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Medium', 1, 4500, 3, 20, 2, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Medium' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 4500, branch_limit = 3, employee_limit = 20, counter_limit = 2, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Medium' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Medium', 12, 45000, 3, 20, 2, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Medium' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 45000, branch_limit = 3, employee_limit = 20, counter_limit = 2, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Medium' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Medium' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, r.module_key FROM subscription_plans p, module_registry r
WHERE p.name = 'Medium' AND p.deleted_at IS NULL;

-- ---------- Enterprise (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Enterprise', 1, 6500, 10, NULL, 10, 14, 7, '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Enterprise' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 6500, branch_limit = 10, employee_limit = NULL, counter_limit = 10, feature_flags = '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Enterprise' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Enterprise', 12, 65000, 10, NULL, 10, 14, 7, '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Enterprise' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 65000, branch_limit = 10, employee_limit = NULL, counter_limit = 10, feature_flags = '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Enterprise' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Enterprise' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, r.module_key FROM subscription_plans p, module_registry r
WHERE p.name = 'Enterprise' AND p.deleted_at IS NULL;

-- Page-level grants (owner, 9 Dec 2026): the catalogue above maintains
-- plan_modules for the seeded plans; mirror it into plan_pages (a granted
-- module = all of its pages granted) so the seeded plans carry the same
-- page grants this seed's module sets imply. Pairs generated from
-- apps/api/src/modules/page-registry.ts — never edit by hand.
DELETE FROM plan_pages WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name IN ('Basic — Option 1', 'Basic — Option 2', 'Medium', 'Enterprise') AND deleted_at IS NULL);
INSERT INTO plan_pages (plan_id, page_key)
SELECT pm.plan_id, pairs.page_key
  FROM plan_modules pm
  JOIN (VALUES
    ('dashboard', 'dashboard'),
    ('gold_cast', 'gold_cast'),
    ('gold_cast', 'gold_cast.cast_calculator'),
    ('gold_cast_jewellery', 'gold_cast_jewellery'),
    ('jewellery_order', 'jewellery_order'),
    ('jewellery_receive', 'jewellery_receive'),
    ('gold_cash', 'gold_cash.receive'),
    ('gold_cash', 'gold_cash.payment'),
    ('visits', 'visits'),
    ('expenses', 'expenses'),
    ('gold_conversion', 'gold_conversion'),
    ('stock_conversion', 'stock_conversion'),
    ('hr_payroll', 'hr_payroll.salary_setup'),
    ('hr_payroll', 'hr_payroll.attendance'),
    ('hr_payroll', 'hr_payroll.advances'),
    ('hr_payroll', 'hr_payroll.bonuses'),
    ('hr_payroll', 'hr_payroll.payroll'),
    ('workshop', 'workshop.job_cards'),
    ('workshop', 'workshop.karigar_balances'),
    ('workshop', 'workshop.charges'),
    ('workshop', 'workshop.loss_entries'),
    ('old_gold_purchase', 'old_gold_purchase'),
    ('ready_made_sales', 'ready_made_sales.counter'),
    ('ready_made_sales', 'ready_made_sales.stock_items'),
    ('inter_branch_transfer', 'inter_branch_transfer'),
    ('party_accounts', 'party_accounts'),
    ('party_accounts', 'party_accounts.types'),
    ('counter_transfer', 'counter_transfer'),
    ('melting_refining', 'melting_refining'),
    ('repair_jobs', 'repair_jobs'),
    ('photos_attachments', 'photos_attachments'),
    ('crm_reminders', 'crm_reminders.message_templates'),
    ('crm_reminders', 'crm_reminders.balance_followups'),
    ('crm_reminders', 'crm_reminders.occasions'),
    ('crm_reminders', 'crm_reminders.ready_for_collection'),
    ('crm_reminders', 'crm_reminders.owner_summary'),
    ('crm_reminders', 'crm_reminders.message_log'),
    ('reports', 'reports.party_balances'),
    ('reports', 'reports.party_ledger'),
    ('reports', 'reports.stock_report'),
    ('reports', 'reports.cash_in_hand'),
    ('reports', 'reports.daily_summary'),
    ('reports', 'reports.registers'),
    ('reports', 'reports.print_voucher'),
    ('reports', 'reports.print_templates'),
    ('products', 'products.categories'),
    ('products', 'products.products'),
    ('sharing', 'sharing')
       ) AS pairs(module_key, page_key) ON pairs.module_key = pm.module_key
 WHERE pm.plan_id IN (SELECT id FROM subscription_plans WHERE name IN ('Basic — Option 1', 'Basic — Option 2', 'Medium', 'Enterprise') AND deleted_at IS NULL)
ON CONFLICT DO NOTHING;
