-- Owner 26 Dec 2026: Basic Rs 3,000/month, Medium Rs 4,500/month,
-- Enterprise Rs 6,500/month; yearly = 1 month free (11 x monthly):
-- 33,000 / 49,500 / 71,500. Catalogue rows only — existing
-- subscriptions and invoices keep their price snapshots unchanged.
UPDATE subscription_plans SET price = 3000
 WHERE name IN ('Basic — Option 1', 'Basic — Option 2') AND duration_months = 1 AND deleted_at IS NULL;
UPDATE subscription_plans SET price = 33000
 WHERE name IN ('Basic — Option 1', 'Basic — Option 2') AND duration_months = 12 AND deleted_at IS NULL;
UPDATE subscription_plans SET price = 4500
 WHERE name = 'Medium' AND duration_months = 1 AND deleted_at IS NULL;
UPDATE subscription_plans SET price = 49500
 WHERE name = 'Medium' AND duration_months = 12 AND deleted_at IS NULL;
UPDATE subscription_plans SET price = 6500
 WHERE name = 'Enterprise' AND duration_months = 1 AND deleted_at IS NULL;
UPDATE subscription_plans SET price = 71500
 WHERE name = 'Enterprise' AND duration_months = 12 AND deleted_at IS NULL;
