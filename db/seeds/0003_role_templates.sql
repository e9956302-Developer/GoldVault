-- GoldVault — platform role templates (admin batch SB3; adoption A2 tier 1).
-- Platform-scope roles (company_id NULL) holding DEFAULT rights. Onboarding
-- copies them into each new company; the company then adjusts its own copies
-- (tier 2) and per-user overrides sit on top (tier 3). Rights are the real
-- keys the services enforce. Idempotent: safe to re-run.

INSERT INTO roles (company_id, name)
SELECT NULL, 'Manager' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE company_id IS NULL AND name = 'Manager');
INSERT INTO roles (company_id, name)
SELECT NULL, 'Cashier' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE company_id IS NULL AND name = 'Cashier');
INSERT INTO roles (company_id, name)
SELECT NULL, 'Technician' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE company_id IS NULL AND name = 'Technician');

-- Manager: runs a branch day to day. Deliberately EXCLUDES payroll finalise /
-- override and workshop loss-charging — those stay with the Owner by default.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k FROM roles r, unnest(ARRAY[
  'parties.view','parties.add','parties.edit','parties.manage','parties.types.view','parties.types.manage','products.view','products.manage','products.categories.view','products.categories.manage','counters.view','counters.manage','counters.verify',
  -- Opening Balances (OB) + Opening Stock (OS): separate pages/grants,
  -- foundation (no package module) — Manager holds both in full
  -- (owner, 17 Dec 2026).
  'opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post',
  'opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post',
  'company_admin.view','company_admin.manage','dashboard.view','attachments.upload','crm.view','crm.manage','crm.send','sharing.share',
  'gold_cash.receive.create','gold_cash.receive.post','gold_cash.receive.return',
  'gold_cash.payment.create','gold_cash.payment.post','gold_cash.payment.return',
  'gold_cast.create','gold_cast.post','gold_cast.return','gold_rate.set','gold_rate.view',
  -- Cast Calculator (owner plan, 1 Jan 2027): own right family
  -- inside the gold_cast package module; Manager holds all seven.
  'cast_calculator.view','cast_calculator.add','cast_calculator.edit','cast_calculator.delete','cast_calculator.restore','cast_calculator.print','cast_calculator.export',
  'gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return',
  'jewellery_order.create','jewellery_order.post','jewellery_order.return',
  'jewellery_receive.create','jewellery_receive.post','jewellery_receive.return',
  'expenses.create',
  'gold_conversion.create','gold_conversion.post','gold_conversion.return',
  'stock_conversion.create','stock_conversion.post','stock_conversion.return',
  'hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare',
  'workshop.create','workshop.post','workshop.return','workshop.close',
  'old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return',
  -- Sales + Stock Items (Tags): separate pages/grants, one module
  -- (owner, 17 Dec 2026). Manager holds both pages in full.
  'sales.view','sales.add','sales.edit','sales.delete','sales.restore','sales.print','sales.export','sales.return','sales.post','sales.create','sales.approve_discount',
  'stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','stock_items.print','stock_items.export',
  'inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return',
  'counter_transfer.create','counter_transfer.post',
  'melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close',
  'repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return',
  'dashboard.view','audit.view',
  'visits.view','visits.add','visits.edit','visits.close','visits.reopen','visits.print','visits.export','visits.delete','visits.restore'
]) AS k
WHERE r.company_id IS NULL AND r.name = 'Manager'
ON CONFLICT DO NOTHING;

-- Cashier: counter work only — no returns, no masters beyond parties lookup.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k FROM roles r, unnest(ARRAY[
  'parties.view','parties.add','parties.edit','parties.manage','parties.types.view','attachments.upload','gold_rate.view',
  -- Counters view only (owner, 17 Dec 2026): an assigned Cashier
  -- reaches Counters to open/close their own session; manage and
  -- verify stay with Manager.
  'counters.view',
  'gold_cash.receive.create','gold_cash.receive.post',
  'gold_cash.payment.create','gold_cash.payment.post',
  -- Sales as before; Stock Items view only (owner, 17 Dec 2026) —
  -- tagging is a Stock Items grant Cashier no longer holds by
  -- default. The sale's tag picker rides sales.create.
  'sales.create','sales.post','stock_items.view',
  'expenses.create',
  'counter_transfer.create','counter_transfer.post',
  'repair_jobs.create','repair_jobs.status','repair_jobs.deliver',
  'visits.view','visits.add','visits.edit','visits.close','visits.print'
]) AS k
WHERE r.company_id IS NULL AND r.name = 'Cashier'
ON CONFLICT DO NOTHING;

-- Technician: bench work — repairs and workshop jobs.
INSERT INTO role_rights (role_id, right_key)
SELECT r.id, k FROM roles r, unnest(ARRAY[
  'attachments.upload','gold_rate.view',
  'repair_jobs.create','repair_jobs.status',
  'workshop.create','workshop.post','workshop.return'
]) AS k
WHERE r.company_id IS NULL AND r.name = 'Technician'
ON CONFLICT DO NOTHING;
