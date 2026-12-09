-- Page-level plan grants (owner, 9 Dec 2026): a plan grants PAGES, not
-- whole modules. plan_pages is the plan's page list; company_pages mirrors
-- company_modules for the company's current page grants. plan_modules /
-- company_modules stay as the derived module-level grant (a module is
-- granted when at least one of its pages is granted) so the API package
-- gate and every existing reader keep working unchanged.
-- The (module_key, page_key) pairs below are generated from
-- apps/api/src/modules/page-registry.ts — never edit them by hand.
CREATE TABLE IF NOT EXISTS plan_pages (
    plan_id  uuid NOT NULL REFERENCES subscription_plans(id),
    page_key text NOT NULL,
    PRIMARY KEY (plan_id, page_key)
);
CREATE TABLE IF NOT EXISTS company_pages (
    company_id uuid NOT NULL REFERENCES companies(id),
    page_key   text NOT NULL,
    PRIMARY KEY (company_id, page_key)
);

-- Backfill: every existing plan/company keeps exactly what it has today —
-- a granted module becomes all of its pages granted.
INSERT INTO plan_pages (plan_id, page_key)
SELECT pm.plan_id, pairs.page_key
  FROM plan_modules pm
  JOIN (VALUES
    ('gold_cast', 'gold_cast'),
    ('gold_cast_jewellery', 'gold_cast_jewellery'),
    ('jewellery_order', 'jewellery_order'),
    ('jewellery_receive', 'jewellery_receive'),
    ('gold_cash', 'gold_cash'),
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
ON CONFLICT DO NOTHING;

INSERT INTO company_pages (company_id, page_key)
SELECT cm.company_id, pairs.page_key
  FROM company_modules cm
  JOIN (VALUES
    ('gold_cast', 'gold_cast'),
    ('gold_cast_jewellery', 'gold_cast_jewellery'),
    ('jewellery_order', 'jewellery_order'),
    ('jewellery_receive', 'jewellery_receive'),
    ('gold_cash', 'gold_cash'),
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
       ) AS pairs(module_key, page_key) ON pairs.module_key = cm.module_key
ON CONFLICT DO NOTHING;
