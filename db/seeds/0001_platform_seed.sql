-- GoldVault — platform seed (run once after migrations; idempotent)
-- The platform company hosts SaaS admin employees; it is never a tenant.
-- Stable platform marker (migration 0042): exactly one is_platform company;
-- resolution is by this flag, never by name (a tenant may share the name).
INSERT INTO companies (name, status, is_platform)
SELECT 'GoldVault Platform', 'active', true
WHERE NOT EXISTS (SELECT 1 FROM companies WHERE is_platform);

-- Platform role: company_id NULL marks platform scope; '*' right = all.
INSERT INTO roles (company_id, name)
SELECT NULL, 'SaaS Admin' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE company_id IS NULL AND name = 'SaaS Admin');
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, '*' FROM roles r WHERE r.company_id IS NULL AND r.name = 'SaaS Admin'
ON CONFLICT DO NOTHING;

-- The ONE module registry (spec sections 4, 5, 6, 7, 9, 16).
INSERT INTO module_registry (module_key, display_name, sort_order) VALUES
  ('dashboard',            'Dashboard',                 5),
  ('gold_cast',            'Gold Cast',                 10),
  ('gold_cast_jewellery',  'Gold Cast Jewellery',       20),
  ('jewellery_order',      'Jewellery Order',           30),
  ('jewellery_receive',    'Jewellery Receive',         40),
  ('gold_cash',            'Gold/Cash',                   50),
  ('visits',               'Customer Visits',         55),
  ('expenses',             'Expenses',                  60),
  ('gold_conversion',      'Gold Conversion',           70),
  ('stock_conversion',     'Stock Conversion',          80),
  ('hr_payroll',           'HR & Payroll',              90),
  ('workshop',             'Jewellery Workshop',        100),
  ('old_gold_purchase',    'Old Gold Purchase',         110),
  ('ready_made_sales',     'Ready-made Sales',          120),
  ('inter_branch_transfer','Inter-Branch Stock Transfer', 130),
  ('party_accounts',       'Party Accounts',            140),
  ('counter_transfer',     'Counter Cash/Gold Transfer', 150),
  ('melting_refining',     'Melting & Refining',        160),
  ('repair_jobs',          'Repair Jobs',               170),
  ('photos_attachments',   'Photos & Attachments',      180),
  ('crm_reminders',        'CRM Reminders',             190),
  ('reports',              'Reports & Printing',        200)
ON CONFLICT (module_key) DO NOTHING;
