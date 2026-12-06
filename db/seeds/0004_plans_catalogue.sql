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
--   common to all four: ready_made_sales, old_gold_purchase,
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
SELECT 'Basic — Option 1', 1, 2500, 1, 5, 2, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 1' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 2500, branch_limit = 1, employee_limit = 5, counter_limit = 2, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 1' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 1', 12, 25000, 1, 5, 2, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 1' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 25000, branch_limit = 1, employee_limit = 5, counter_limit = 2, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 1' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Basic — Option 1' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, k FROM subscription_plans p, unnest(ARRAY[
  'ready_made_sales','old_gold_purchase','jewellery_receive','party_accounts','reports','expenses','counter_transfer',
  'gold_cash','gold_cast','products'
]) AS k WHERE p.name = 'Basic — Option 1' AND p.deleted_at IS NULL;

-- ---------- Basic — Option 2 (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 2', 1, 2500, 1, 5, 2, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 2' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 2500, branch_limit = 1, employee_limit = 5, counter_limit = 2, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 2' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Basic — Option 2', 12, 25000, 1, 5, 2, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Basic — Option 2' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 25000, branch_limit = 1, employee_limit = 5, counter_limit = 2, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": false, "branding": false}'::jsonb, is_active = true
WHERE name = 'Basic — Option 2' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Basic — Option 2' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, k FROM subscription_plans p, unnest(ARRAY[
  'ready_made_sales','old_gold_purchase','jewellery_receive','party_accounts','reports','expenses','counter_transfer',
  'gold_cash','gold_cast_jewellery','jewellery_order','products'
]) AS k WHERE p.name = 'Basic — Option 2' AND p.deleted_at IS NULL;

-- ---------- Medium (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Medium', 1, 4000, 3, 20, 4, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Medium' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 4000, branch_limit = 3, employee_limit = 20, counter_limit = 4, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Medium' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Medium', 12, 40000, 3, 20, 4, 14, 7, '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Medium' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 40000, branch_limit = 3, employee_limit = 20, counter_limit = 4, feature_flags = '{"biometric_import": false, "cross_company_sharing": false, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Medium' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Medium' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, r.module_key FROM subscription_plans p, module_registry r
WHERE p.name = 'Medium' AND p.deleted_at IS NULL;

-- ---------- Enterprise (monthly + yearly) ----------
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Enterprise', 1, 6000, 10, NULL, NULL, 14, 7, '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Enterprise' AND duration_months = 1 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 6000, branch_limit = 10, employee_limit = NULL, counter_limit = NULL, feature_flags = '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Enterprise' AND duration_months = 1 AND deleted_at IS NULL;
INSERT INTO subscription_plans (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active)
SELECT 'Enterprise', 12, 60000, 10, NULL, NULL, 14, 7, '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, true
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE name = 'Enterprise' AND duration_months = 12 AND deleted_at IS NULL);
UPDATE subscription_plans SET price = 60000, branch_limit = 10, employee_limit = NULL, counter_limit = NULL, feature_flags = '{"biometric_import": true, "cross_company_sharing": true, "custom_print_templates": true, "branding": true}'::jsonb, is_active = true
WHERE name = 'Enterprise' AND duration_months = 12 AND deleted_at IS NULL;
DELETE FROM plan_modules WHERE plan_id IN (SELECT id FROM subscription_plans WHERE name = 'Enterprise' AND deleted_at IS NULL);
INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, r.module_key FROM subscription_plans p, module_registry r
WHERE p.name = 'Enterprise' AND p.deleted_at IS NULL;
