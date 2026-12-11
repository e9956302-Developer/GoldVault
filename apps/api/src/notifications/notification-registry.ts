/**
 * Notification type registry — the single source for the in-app
 * notification centre (plan section 2 catalogue). Every type the three
 * panels will ever receive is defined here up front; Batches 1-3 only add
 * producer calls, never registry or UI changes.
 *
 * audience kinds (resolved centrally in NotificationsService):
 *  - 'saas_admins'    active employees holding the platform 'SaaS Admin' role
 *  - 'company_admins' active employees of the payload company holding the
 *                     company 'Owner' role
 *  - 'branch_right'   active employees of the payload company assigned to
 *                     the payload branch who hold rightKey ('x.*' = any
 *                     right under that prefix; role rights + per-user
 *                     grant/revoke overrides honoured)
 *  - 'employee'       the single payload recipientEmployeeId
 *
 * defaultOn is the launch preference flag (plan decision D4): everything
 * ships on; per-user switches later read this without a data-model change.
 */
export type NotificationTone = 'info' | 'attention' | 'urgent';
export type NotificationAudience = 'saas_admins' | 'company_admins' | 'branch_right' | 'employee';

export interface NotificationType {
  key: string;
  label: string;
  audience: NotificationAudience;
  tone: NotificationTone;
  defaultOn: boolean;
  /** Default deep link; producers may override per event. */
  linkPath: string;
  /** branch_right audience only: right key, or 'prefix.*' for any right
   *  under the prefix. Producers may override via payload.rightKey. */
  rightKey?: string;
}

const T = (
  key: string,
  label: string,
  audience: NotificationAudience,
  tone: NotificationTone,
  linkPath: string,
  rightKey?: string,
): NotificationType => ({ key, label, audience, tone, defaultOn: true, linkPath, rightKey });

export const NOTIFICATION_TYPES: NotificationType[] = [
  // ---- SaaS Admin panel (plan 2.1) ----
  T('trial_request_received', 'Trial request received', 'saas_admins', 'attention', '/admin/trial-requests'),
  T('payment_submitted', 'Payment submitted', 'saas_admins', 'attention', '/admin/payments'),
  T('saas_subscription_expiring', 'Subscription expiring soon', 'saas_admins', 'attention', '/admin/companies'),
  T('saas_subscription_grace', 'Subscription in grace', 'saas_admins', 'attention', '/admin/companies'),
  T('saas_subscription_expired', 'Subscription expired', 'saas_admins', 'urgent', '/admin/companies'),
  T('invoice_overdue', 'Invoice overdue', 'saas_admins', 'attention', '/admin/payments'),
  T('company_suspended', 'Company suspended', 'saas_admins', 'attention', '/admin/companies'),
  T('company_reactivated', 'Company reactivated', 'saas_admins', 'info', '/admin/companies'),
  T('company_cancelled', 'Company cancelled', 'saas_admins', 'urgent', '/admin/companies'),
  T('company_plan_changed', 'Company plan changed', 'saas_admins', 'info', '/admin/companies'),

  // ---- Company Admin panel (plan 2.2) ----
  T('subscription_invoice_issued', 'Invoice issued', 'company_admins', 'attention', '/company/subscription'),
  T('subscription_payment_verified', 'Payment verified', 'company_admins', 'info', '/company/subscription'),
  T('subscription_payment_rejected', 'Payment rejected', 'company_admins', 'urgent', '/company/subscription'),
  T('subscription_payment_reversed', 'Payment reversed', 'company_admins', 'urgent', '/company/subscription'),
  T('subscription_expiring_soon', 'Subscription expiring soon', 'company_admins', 'attention', '/company/subscription'),
  T('subscription_grace_started', 'Subscription in grace', 'company_admins', 'urgent', '/company/subscription'),
  T('subscription_expired', 'Subscription expired', 'company_admins', 'urgent', '/company/subscription'),
  T('subscription_suspended', 'Subscription suspended', 'company_admins', 'urgent', '/company/subscription'),
  T('subscription_reactivated', 'Subscription reactivated', 'company_admins', 'info', '/company/subscription'),
  T('subscription_cancelled', 'Subscription cancelled', 'company_admins', 'urgent', '/company/subscription'),
  T('trial_ending', 'Trial ending', 'company_admins', 'attention', '/company/subscription'),
  T('branch_gold_rate_stale', 'Branch gold rate stale', 'company_admins', 'attention', '/company/branches'),
  T('branch_deleted', 'Branch deleted', 'company_admins', 'urgent', '/company/branches'),
  T('counter_session_left_open', 'Counter session left open', 'company_admins', 'attention', '/counters'),
  T('crm_reminders_due', 'CRM reminders due', 'company_admins', 'info', '/crm'),
  T('employee_created', 'Employee created', 'company_admins', 'info', '/company/staff'),
  T('employee_authenticator_reset', 'Authenticator reset', 'company_admins', 'attention', '/company/staff'),
  T('owner_account_created', 'Owner account created', 'company_admins', 'attention', '/home'),
  T('owner_account_suspended', 'Owner account suspended', 'company_admins', 'urgent', '/home'),
  T('owner_account_reactivated', 'Owner account reactivated', 'company_admins', 'info', '/home'),
  T('owner_account_deleted', 'Owner account deleted', 'company_admins', 'urgent', '/home'),
  T('owner_account_password_reset', 'Owner password reset', 'company_admins', 'attention', '/home'),
  T('owner_account_authenticator_reset', 'Owner authenticator reset', 'company_admins', 'attention', '/home'),

  // ---- Employee panel (plan 2.3) ----
  // No repair_jobs.view right exists (list is ungated; writes are
  // create/status/deliver/return), so the repair audience is any holder of
  // a repair_jobs.* right at the branch — a cashier without one is excluded.
  T('repair_ready', 'Repair ready', 'branch_right', 'attention', '/repairs', 'repair_jobs.*'),
  T('order_ready', 'Order ready', 'branch_right', 'attention', '/jewellery-order', 'jewellery_order.*'),
  T('workshop_job_assigned', 'Workshop job assigned', 'employee', 'info', '/workshop'),
  T('workshop_material_returned', 'Workshop material returned', 'branch_right', 'info', '/workshop', 'workshop.*'),
  T('crm_reminder_due', 'CRM reminder due', 'branch_right', 'info', '/crm', 'crm.*'),
  T('branch_gold_rate_changed', 'Branch gold rate changed', 'branch_right', 'info', '/gold-cast', 'gold_rate.view'),
  T('payroll_finalised', 'Payroll finalised', 'employee', 'info', '/hr'),
  T('counter_session_opened', 'Counter session opened', 'branch_right', 'info', '/counters', 'counters.*'),
  T('counter_session_closed', 'Counter session closed', 'branch_right', 'info', '/counters', 'counters.*'),
];

export const NOTIFICATION_TYPE_MAP: ReadonlyMap<string, NotificationType> = new Map(
  NOTIFICATION_TYPES.map((t) => [t.key, t]),
);

export function notificationType(key: string): NotificationType {
  const type = NOTIFICATION_TYPE_MAP.get(key);
  if (!type) throw new Error(`Unknown notification type: ${key}`);
  return type;
}
