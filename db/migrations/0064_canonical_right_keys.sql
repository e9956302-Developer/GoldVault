-- Canonical right keys (FULL AUDIT Lane A, 16 Dec 2026).
-- The permission matrix once wrote registry page keys
-- (party_accounts.edit, products.products.add, crm_reminders.*.add,
-- workshop.job_cards.add, ready_made_sales.counter.add,
-- hr_payroll.advances.add, photos_attachments.add) and the gold
-- expense family used gold_expense.* — none of which any service
-- enforces, so a role ticked in the matrix gained nothing, its menu
-- stayed hidden, and the alias prefixes also slipped the package
-- cut. Translate every stored alias to the API's canonical key.
-- Individual revokes are translated too and still win: where both
-- spellings exist for one employee, the revoke survives.
-- Idempotent: after translation no alias rows remain.

-- role_rights: insert canonical, then drop the alias rows.
INSERT INTO role_rights (role_id, right_key)
SELECT rr.role_id,
  CASE
    WHEN rr.right_key LIKE 'party_accounts.types.%' THEN 'parties.types.' || split_part(rr.right_key, '.', 3)
    WHEN rr.right_key LIKE 'party_accounts.%' THEN 'parties.' || split_part(rr.right_key, '.', 2)
    WHEN rr.right_key LIKE 'products.products.%' THEN 'products.' || split_part(rr.right_key, '.', 3)
    WHEN rr.right_key LIKE 'ready_made_sales.counter.%' THEN 'ready_made_sales.' || split_part(rr.right_key, '.', 3)
    WHEN rr.right_key LIKE 'ready_made_sales.stock_items.%' THEN 'ready_made_sales.' || split_part(rr.right_key, '.', 3)
    WHEN rr.right_key ~ '^workshop\.(job_cards|karigar_balances|charges|loss_entries)\.'
      THEN 'workshop.' || split_part(rr.right_key, '.', 3)
    WHEN rr.right_key ~ '^crm_reminders\.[a-z_]+\.' THEN 'crm.' || split_part(rr.right_key, '.', 3)
    WHEN rr.right_key LIKE 'photos_attachments.%' THEN 'attachments.upload'
    WHEN rr.right_key LIKE 'gold_expense.%' THEN 'expenses.' || split_part(rr.right_key, '.', 2)
    WHEN rr.right_key LIKE 'hr_payroll.advances.%' THEN 'hr_payroll.advance'
    WHEN rr.right_key LIKE 'hr_payroll.bonuses.%' THEN 'hr_payroll.bonus'
    WHEN rr.right_key LIKE 'hr_payroll.attendance.%' THEN 'hr_payroll.attendance'
    WHEN rr.right_key = 'hr_payroll.payroll.post' THEN 'hr_payroll.finalise'
    WHEN rr.right_key = 'hr_payroll.payroll.approve' THEN 'hr_payroll.override'
    WHEN rr.right_key LIKE 'hr_payroll.payroll.%' THEN 'hr_payroll.prepare'
  END
  FROM role_rights rr
 WHERE rr.right_key ~ '^(party_accounts\.|products\.products\.|ready_made_sales\.(counter|stock_items)\.|workshop\.(job_cards|karigar_balances|charges|loss_entries)\.|crm_reminders\.[a-z_]+\.|photos_attachments\.|gold_expense\.|hr_payroll\.(advances|bonuses|attendance|payroll)\.)'
ON CONFLICT DO NOTHING;

DELETE FROM role_rights
 WHERE right_key ~ '^(party_accounts\.|products\.products\.|ready_made_sales\.(counter|stock_items)\.|workshop\.(job_cards|karigar_balances|charges|loss_entries)\.|crm_reminders\.[a-z_]+\.|photos_attachments\.|gold_expense\.|hr_payroll\.(advances|bonuses|attendance|payroll)\.)';

-- employee_rights, revokes first so a translated revoke flips any
-- canonical grant; grants then fill only where nothing exists.
INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id,
  CASE
    WHEN er.right_key LIKE 'party_accounts.types.%' THEN 'parties.types.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'party_accounts.%' THEN 'parties.' || split_part(er.right_key, '.', 2)
    WHEN er.right_key LIKE 'products.products.%' THEN 'products.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'ready_made_sales.counter.%' THEN 'ready_made_sales.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'ready_made_sales.stock_items.%' THEN 'ready_made_sales.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key ~ '^workshop\.(job_cards|karigar_balances|charges|loss_entries)\.'
      THEN 'workshop.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key ~ '^crm_reminders\.[a-z_]+\.' THEN 'crm.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'photos_attachments.%' THEN 'attachments.upload'
    WHEN er.right_key LIKE 'gold_expense.%' THEN 'expenses.' || split_part(er.right_key, '.', 2)
    WHEN er.right_key LIKE 'hr_payroll.advances.%' THEN 'hr_payroll.advance'
    WHEN er.right_key LIKE 'hr_payroll.bonuses.%' THEN 'hr_payroll.bonus'
    WHEN er.right_key LIKE 'hr_payroll.attendance.%' THEN 'hr_payroll.attendance'
    WHEN er.right_key = 'hr_payroll.payroll.post' THEN 'hr_payroll.finalise'
    WHEN er.right_key = 'hr_payroll.payroll.approve' THEN 'hr_payroll.override'
    WHEN er.right_key LIKE 'hr_payroll.payroll.%' THEN 'hr_payroll.prepare'
  END,
  'revoke', er.granted_by
  FROM employee_rights er
 WHERE er.effect = 'revoke'
   AND er.right_key ~ '^(party_accounts\.|products\.products\.|ready_made_sales\.(counter|stock_items)\.|workshop\.(job_cards|karigar_balances|charges|loss_entries)\.|crm_reminders\.[a-z_]+\.|photos_attachments\.|gold_expense\.|hr_payroll\.(advances|bonuses|attendance|payroll)\.)'
ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'revoke';

INSERT INTO employee_rights (employee_id, right_key, effect, granted_by)
SELECT er.employee_id,
  CASE
    WHEN er.right_key LIKE 'party_accounts.types.%' THEN 'parties.types.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'party_accounts.%' THEN 'parties.' || split_part(er.right_key, '.', 2)
    WHEN er.right_key LIKE 'products.products.%' THEN 'products.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'ready_made_sales.counter.%' THEN 'ready_made_sales.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'ready_made_sales.stock_items.%' THEN 'ready_made_sales.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key ~ '^workshop\.(job_cards|karigar_balances|charges|loss_entries)\.'
      THEN 'workshop.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key ~ '^crm_reminders\.[a-z_]+\.' THEN 'crm.' || split_part(er.right_key, '.', 3)
    WHEN er.right_key LIKE 'photos_attachments.%' THEN 'attachments.upload'
    WHEN er.right_key LIKE 'gold_expense.%' THEN 'expenses.' || split_part(er.right_key, '.', 2)
    WHEN er.right_key LIKE 'hr_payroll.advances.%' THEN 'hr_payroll.advance'
    WHEN er.right_key LIKE 'hr_payroll.bonuses.%' THEN 'hr_payroll.bonus'
    WHEN er.right_key LIKE 'hr_payroll.attendance.%' THEN 'hr_payroll.attendance'
    WHEN er.right_key = 'hr_payroll.payroll.post' THEN 'hr_payroll.finalise'
    WHEN er.right_key = 'hr_payroll.payroll.approve' THEN 'hr_payroll.override'
    WHEN er.right_key LIKE 'hr_payroll.payroll.%' THEN 'hr_payroll.prepare'
  END,
  'grant', er.granted_by
  FROM employee_rights er
 WHERE er.effect = 'grant'
   AND er.right_key ~ '^(party_accounts\.|products\.products\.|ready_made_sales\.(counter|stock_items)\.|workshop\.(job_cards|karigar_balances|charges|loss_entries)\.|crm_reminders\.[a-z_]+\.|photos_attachments\.|gold_expense\.|hr_payroll\.(advances|bonuses|attendance|payroll)\.)'
ON CONFLICT DO NOTHING;

DELETE FROM employee_rights
 WHERE right_key ~ '^(party_accounts\.|products\.products\.|ready_made_sales\.(counter|stock_items)\.|workshop\.(job_cards|karigar_balances|charges|loss_entries)\.|crm_reminders\.[a-z_]+\.|photos_attachments\.|gold_expense\.|hr_payroll\.(advances|bonuses|attendance|payroll)\.)';
