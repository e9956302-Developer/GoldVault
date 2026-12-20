import { dayBounds, dueBucket, effectiveDueAt, nextOccurrence } from './reminder-schedule';
import { effectiveEndOn, renewalBucket } from './renewal-buckets';
import { duplicateMessage, findDuplicateLeads, LeadsService } from './leads.service';
import { RemindersService } from './reminders.service';

const platform: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 'sess-1', deviceId: null, isPlatform: true,
  roles: ['SaaS Admin'], rights: ['*'], modules: [], pages: [], totpPending: false,
};
const tenant: any = { ...platform, isPlatform: false, roles: ['Owner'] };

describe('nextOccurrence (repeat)', () => {
  const at = (iso: string) => new Date(iso);

  it('none never repeats', () => {
    expect(nextOccurrence(at('2026-12-20T04:00:00Z'), 'none', at('2026-12-20T05:00:00Z'))).toBeNull();
  });

  it('daily steps one day, preserving time of day', () => {
    expect(nextOccurrence(at('2026-12-20T04:00:00Z'), 'daily', at('2026-12-20T04:30:00Z'))?.toISOString())
      .toBe('2026-12-21T04:00:00.000Z');
  });

  it('completing late lands on the first future occurrence, not a past one', () => {
    // Due Mon 04:00Z, completed Thu 10:00Z: next is Fri 04:00Z.
    expect(nextOccurrence(at('2026-12-21T04:00:00Z'), 'daily', at('2026-12-24T10:00:00Z'))?.toISOString())
      .toBe('2026-12-25T04:00:00.000Z');
    expect(nextOccurrence(at('2026-12-21T04:00:00Z'), 'weekly', at('2027-01-05T10:00:00Z'))?.toISOString())
      .toBe('2027-01-11T04:00:00.000Z');
  });

  it('weekly steps seven days across a month boundary', () => {
    expect(nextOccurrence(at('2026-12-28T04:00:00Z'), 'weekly', at('2026-12-28T05:00:00Z'))?.toISOString())
      .toBe('2027-01-04T04:00:00.000Z');
  });

  it('monthly clamps to the last day of a short month', () => {
    expect(nextOccurrence(at('2027-01-31T04:00:00Z'), 'monthly', at('2027-01-31T05:00:00Z'))?.toISOString())
      .toBe('2027-02-28T04:00:00.000Z');
    // Leap year.
    expect(nextOccurrence(at('2028-01-31T04:00:00Z'), 'monthly', at('2028-01-31T05:00:00Z'))?.toISOString())
      .toBe('2028-02-29T04:00:00.000Z');
    expect(nextOccurrence(at('2026-12-15T04:00:00Z'), 'monthly', at('2026-12-15T05:00:00Z'))?.toISOString())
      .toBe('2027-01-15T04:00:00.000Z');
  });
});

describe('due buckets (PKT day boundaries)', () => {
  // 2026-12-20 22:52 PKT = 17:52Z. PKT day = 19:00Z prev .. 19:00Z.
  const now = new Date('2026-12-20T17:52:00Z');
  const { dayStart, dayEnd } = dayBounds(now, 300);

  it('bounds the PKT calendar day', () => {
    expect(dayStart.toISOString()).toBe('2026-12-19T19:00:00.000Z');
    expect(dayEnd.toISOString()).toBe('2026-12-20T19:00:00.000Z');
  });

  it('classifies overdue / today / upcoming, boundaries inclusive of today', () => {
    expect(dueBucket(new Date('2026-12-19T18:59:59Z'), dayStart, dayEnd)).toBe('overdue');
    expect(dueBucket(dayStart, dayStart, dayEnd)).toBe('today');
    expect(dueBucket(now, dayStart, dayEnd)).toBe('today');
    expect(dueBucket(dayEnd, dayStart, dayEnd)).toBe('upcoming');
  });

  it('snoozed reminders are due at snoozed_until; done ones never', () => {
    expect(effectiveDueAt({
      status: 'snoozed', remind_at: '2026-12-20T04:00:00Z', snoozed_until: '2026-12-21T04:00:00Z',
    })?.toISOString()).toBe('2026-12-21T04:00:00.000Z');
    expect(effectiveDueAt({
      status: 'pending', remind_at: '2026-12-20T04:00:00Z', snoozed_until: '2026-12-21T04:00:00Z',
    })?.toISOString()).toBe('2026-12-20T04:00:00.000Z');
    expect(effectiveDueAt({
      status: 'done', remind_at: '2026-12-20T04:00:00Z', snoozed_until: null,
    })).toBeNull();
  });
});

describe('RemindersService snooze / complete (mocked db)', () => {
  function harness(row: any) {
    const queries: { sql: string; params: any[] }[] = [];
    const client = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FOR UPDATE')) return { rows: [row] };
        return { rows: [{ ...row, status: 'snoozed', snoozed_until: params[1] }] };
      }),
    };
    const db: any = { withTransaction: (fn: any) => fn(client), platformQuery: jest.fn() };
    const audit: any = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
    return { svc: new RemindersService(db, audit), queries, audit };
  }
  const baseRow = {
    id: 'r1', title: 'Call Gujrat Jewellers', type: 'call', status: 'pending',
    remind_at: new Date(Date.now() - 3600000), repeat: 'none', snoozed_until: null,
  };

  it('snooze by hours sets status snoozed with a future instant and audits', async () => {
    const { svc, queries, audit } = harness({ ...baseRow });
    const before = Date.now();
    const row = await svc.snooze(platform, 'r1', { hours: 3 });
    const update = queries.find((q) => q.sql.includes("status = 'snoozed'"))!;
    const until = new Date(update.params[1]).getTime();
    expect(until).toBeGreaterThanOrEqual(before + 3 * 3600000 - 1000);
    expect(until).toBeLessThanOrEqual(Date.now() + 3 * 3600000 + 1000);
    expect(row.status).toBe('snoozed');
    expect(audit.logDiff).toHaveBeenCalled();
  });

  it('snooze refuses a past instant, zero hours and done reminders', async () => {
    const { svc } = harness({ ...baseRow });
    await expect(svc.snooze(platform, 'r1', { until: '2020-01-01T00:00:00Z' }))
      .rejects.toThrow(/in the future/);
    await expect(svc.snooze(platform, 'r1', { hours: 0 })).rejects.toThrow(/positive/);
    const done = harness({ ...baseRow, status: 'done' });
    await expect(done.svc.snooze(platform, 'r1', { hours: 1 })).rejects.toThrow(/done/);
  });

  it('non-platform users are refused everywhere', async () => {
    const { svc } = harness({ ...baseRow });
    await expect(svc.list(tenant)).rejects.toThrow(/SaaS Admin only/);
    await expect(svc.snooze(tenant, 'r1', { hours: 1 })).rejects.toThrow(/SaaS Admin only/);
  });
});

describe('lead duplicate phone check', () => {
  const existing = [
    { id: 'l1', person: 'Waqar', shop: 'Gujrat Jewellers', status: 'contacted', phone: '0300-1234567', whatsapp: null },
    { id: 'l2', person: 'Ali', shop: null, status: 'new', phone: '042-3578123', whatsapp: '0321-7654321' },
  ];

  it('matches the same number across phone/whatsapp fields', () => {
    expect(findDuplicateLeads(existing, { phone: null, whatsapp: '0300-1234567' }))
      .toEqual([{ id: 'l1', person: 'Waqar', shop: 'Gujrat Jewellers', status: 'contacted', matchedOn: 'phone' }]);
    expect(findDuplicateLeads(existing, { phone: '0321-7654321', whatsapp: null })[0].id).toBe('l2');
  });

  it('no match for a fresh number, no numbers, or the lead itself', () => {
    expect(findDuplicateLeads(existing, { phone: '0333-9999999', whatsapp: null })).toEqual([]);
    expect(findDuplicateLeads(existing, { phone: null, whatsapp: null })).toEqual([]);
    expect(findDuplicateLeads(existing, { phone: '0300-1234567', whatsapp: null }, 'l1')).toEqual([]);
  });

  it('message names the existing lead and the number', () => {
    const msg = duplicateMessage(
      findDuplicateLeads(existing, { phone: '0300-1234567', whatsapp: null }), '0300-1234567');
    expect(msg).toContain('Waqar (Gujrat Jewellers)');
    expect(msg).toContain('0300-1234567');
  });

  it('create blocks a duplicate (canonicalised from +92) unless allowed', async () => {
    const client = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM admin_leads') && sql.includes('ANY')) {
          return { rows: [existing[0]] };
        }
        if (sql.includes('INSERT INTO admin_leads')) {
          return { rows: [{ id: 'l9', person: 'New Person', shop: null, follow_up_at: null }] };
        }
        return { rows: [] };
      }),
    };
    const db: any = { withTransaction: (fn: any) => fn(client), platformQuery: jest.fn() };
    const audit: any = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
    const svc = new LeadsService(db, audit);
    await expect(svc.create(platform, { person: 'New Person', phone: '+92 300 1234567' }))
      .rejects.toThrow(/already exists: Waqar/);
    const created = await svc.create(platform, {
      person: 'New Person', phone: '+92 300 1234567', allowDuplicate: true,
    });
    expect(created.id).toBe('l9');
  });
});

describe('renewal buckets', () => {
  const today = '2026-12-20';
  const row = (over: any = {}) => ({
    status: 'active',
    trial_ends_on: null,
    current_period_end: '2027-03-01',
    grace_ends_on: null,
    snapshot: { grace_days: 7 },
    oldest_unpaid_due_on: null,
    ...over,
  });

  it('expiring windows: 30 / 7 / 1 day boundaries', () => {
    expect(renewalBucket(row({ current_period_end: '2027-01-19' }), today)).toBe('due_30'); // 30
    expect(renewalBucket(row({ current_period_end: '2027-01-20' }), today)).toBe('later'); // 31
    expect(renewalBucket(row({ current_period_end: '2026-12-27' }), today)).toBe('due_7'); // 7
    expect(renewalBucket(row({ current_period_end: '2026-12-28' }), today)).toBe('due_30'); // 8
    expect(renewalBucket(row({ current_period_end: '2026-12-21' }), today)).toBe('due_1'); // 1
    expect(renewalBucket(row({ current_period_end: '2026-12-20' }), today)).toBe('due_1'); // 0
  });

  it('grace then expired, from period end + grace days', () => {
    expect(renewalBucket(row({ current_period_end: '2026-12-19' }), today)).toBe('grace');
    expect(renewalBucket(row({ current_period_end: '2026-12-13' }), today)).toBe('grace'); // grace ends 20th
    expect(renewalBucket(row({ current_period_end: '2026-12-12' }), today)).toBe('expired');
    expect(renewalBucket(row({
      current_period_end: '2026-12-19', grace_ends_on: '2026-12-19',
    }), today)).toBe('expired');
  });

  it('overdue money outranks the expiring windows but not grace/expired', () => {
    expect(renewalBucket(row({
      current_period_end: '2027-03-01', oldest_unpaid_due_on: '2026-12-19',
    }), today)).toBe('overdue');
    expect(renewalBucket(row({
      current_period_end: '2026-12-25', oldest_unpaid_due_on: '2026-12-19',
    }), today)).toBe('overdue');
    expect(renewalBucket(row({
      current_period_end: '2027-03-01', oldest_unpaid_due_on: '2026-12-20',
    }), today)).toBe('later'); // due today is not overdue yet
    expect(renewalBucket(row({
      current_period_end: '2026-12-19', oldest_unpaid_due_on: '2026-12-01',
    }), today)).toBe('grace');
  });

  it('a running trial buckets by its trial end; a passed trial by period end', () => {
    const trialing = row({
      status: 'trialing', trial_ends_on: '2026-12-24', current_period_end: '2027-01-20',
    });
    expect(effectiveEndOn(trialing, today)).toBe('2026-12-24');
    expect(renewalBucket(trialing, today)).toBe('due_7');
    const passed = row({
      status: 'trialing', trial_ends_on: '2026-12-10', current_period_end: '2027-01-20',
    });
    expect(effectiveEndOn(passed, today)).toBe('2027-01-20');
    expect(renewalBucket(passed, today)).toBe('later');
  });

  it('suspended/cancelled branches are not renewal work', () => {
    expect(renewalBucket(row({ status: 'suspended', current_period_end: '2026-12-21' }), today)).toBeNull();
    expect(renewalBucket(row({ status: 'cancelled', current_period_end: '2026-12-01' }), today)).toBeNull();
  });
});
