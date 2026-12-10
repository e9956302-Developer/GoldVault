import { NotificationsService } from './notifications.service';
import { NOTIFICATION_TYPES, notificationType } from './notification-registry';

/** Fake DbService + fake transaction client recording every query.
 *  Audience queries return canned recipient ids; inserts echo a row
 *  unless dedupeConflict simulates ON CONFLICT DO NOTHING. */
function harness(opts: { recipients?: string[]; dedupeConflict?: boolean } = {}) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    calls.push({ sql, params });
    if (/INSERT INTO notifications/.test(sql)) {
      if (opts.dedupeConflict) return [];
      return [{ id: `n-${params[0]}`, recipient_employee_id: params[0], type_key: params[3] }];
    }
    if (/count\(\*\)/.test(sql)) return [{ count: '3' }];
    return (opts.recipients ?? []).map((id) => ({ id }));
  };
  const db: any = { platformQuery: run };
  const client: any = { query: async (sql: string, params: any[]) => ({ rows: await run(sql, params) }) };
  return { svc: new NotificationsService(db), client, calls };
}

describe('notification registry (plan section 2 catalogue)', () => {
  it('defines the starter types with audiences, tones and links', () => {
    expect(notificationType('trial_request_received')).toMatchObject({
      audience: 'saas_admins', tone: 'attention', linkPath: '/admin/trial-requests',
    });
    expect(notificationType('payment_submitted')).toMatchObject({
      audience: 'saas_admins', tone: 'attention', linkPath: '/admin/payments',
    });
    expect(notificationType('repair_ready')).toMatchObject({
      audience: 'branch_right', rightKey: 'repair_jobs.*', linkPath: '/repairs',
    });
  });

  it('covers all three panels and rejects unknown keys', () => {
    const audiences = new Set(NOTIFICATION_TYPES.map((t) => t.audience));
    expect(audiences).toEqual(new Set(['saas_admins', 'company_admins', 'branch_right', 'employee']));
    expect(NOTIFICATION_TYPES.length).toBeGreaterThanOrEqual(30);
    expect(() => notificationType('nope')).toThrow(/Unknown notification type/);
  });
});

describe('NotificationsService.notify', () => {
  it('saas_admins: resolves platform-role holders and inserts one row each with dedupe guard', async () => {
    const { svc, client, calls } = harness({ recipients: ['a1', 'a2'] });
    const rows = await svc.notify(client, 'trial_request_received', {
      title: 'Trial request received', body: 'Shop · Lahore · 2 branch(es)',
      entityTable: 'trial_requests', entityId: 't1',
    });
    expect(rows.map((r) => r.recipient_employee_id)).toEqual(['a1', 'a2']);
    expect(calls[0].sql).toMatch(/r\.company_id IS NULL AND r\.name = 'SaaS Admin'/);
    const inserts = calls.filter((c) => /INSERT INTO notifications/.test(c.sql));
    expect(inserts).toHaveLength(2);
    expect(inserts[0].sql).toMatch(/ON CONFLICT \(recipient_employee_id, dedupe_key\) WHERE dedupe_key IS NOT NULL\s+DO NOTHING/);
    // recipient, company, branch, type, title, body, link, entity, tone, dedupe
    expect(inserts[0].params).toEqual([
      'a1', null, null, 'trial_request_received', 'Trial request received',
      'Shop · Lahore · 2 branch(es)', '/admin/trial-requests', 'trial_requests', 't1', 'attention', null,
    ]);
  });

  it('branch_right: prefix pattern, branch assignment and grant/revoke overrides in SQL; actor excluded', async () => {
    const { svc, client, calls } = harness({ recipients: ['e1', 'e2'] });
    const rows = await svc.notify(client, 'repair_ready', {
      title: 'Repair ready', body: 'RP-2026-1 · Gold ring',
      companyId: 'c1', branchId: 'b1', entityTable: 'repair_documents', entityId: 'd1',
      excludeEmployeeId: 'e1',
    });
    expect(rows.map((r) => r.recipient_employee_id)).toEqual(['e2']);
    const audience = calls[0];
    expect(audience.sql).toMatch(/employee_branches/);
    expect(audience.sql).toMatch(/effect = 'grant'/);
    expect(audience.sql).toMatch(/effect = 'revoke'/);
    expect(audience.params).toEqual(['c1', 'b1', 'repair_jobs.*', 'repair_jobs.%']);
  });

  it('company_admins: Owner role of the payload company only', async () => {
    const { svc, client, calls } = harness({ recipients: ['o1'] });
    await svc.notify(client, 'subscription_invoice_issued', {
      title: 'Invoice issued', body: 'Rs 2,500', companyId: 'c1',
    });
    expect(calls[0].sql).toMatch(/r\.company_id = e\.company_id AND r\.name = 'Owner'/);
    expect(calls[0].params).toEqual(['c1']);
  });

  it('dedupe conflict inserts nothing and returns no rows to emit', async () => {
    const { svc, client } = harness({ recipients: ['a1'], dedupeConflict: true });
    const rows = await svc.notify(client, 'invoice_overdue', {
      title: 'Invoice overdue', body: 'Rs 2,500', dedupeKey: 'invoice_overdue:c1:2026-12',
    });
    expect(rows).toEqual([]);
  });

  it('employee audience needs no lookup query', async () => {
    const { svc, client, calls } = harness();
    const rows = await svc.notify(client, 'payroll_finalised', {
      title: 'Payroll finalised', body: 'December 2026', recipientEmployeeId: 'e9',
    });
    expect(rows.map((r) => r.recipient_employee_id)).toEqual(['e9']);
    expect(calls).toHaveLength(1); // the insert only
  });
});

describe('NotificationsService.emit / stream', () => {
  it('pushes notification + fresh unread count to that recipient only', async () => {
    const { svc } = harness();
    const got: any[] = [];
    const sub = svc.stream('e2').subscribe((m) => got.push(m));
    await svc.emit([
      { id: 'n1', recipient_employee_id: 'e2', type_key: 'repair_ready' } as any,
      { id: 'n2', recipient_employee_id: 'someone-else', type_key: 'repair_ready' } as any,
    ]);
    sub.unsubscribe();
    expect(got).toHaveLength(1);
    expect(got[0].data).toMatchObject({ kind: 'notification', unreadCount: 3 });
    expect(got[0].data.notification.id).toBe('n1');
  });
});
