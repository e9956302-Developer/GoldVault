import { SupportTicketsService, TICKET_TRANSITIONS, ticketAge } from './support-tickets.service';
import {
  AnnouncementsService, companyInAudience, readCounts, resolveAudience,
} from './announcements.service';

/**
 * SaaS Admin Phase B (options 3 + 5): ticket status transitions + SLA
 * age, announcement audience resolution + read counts, against scripted
 * fakes (no Postgres in the sandbox — SQL shape asserted via writes).
 */

const admin: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};
const companyUser: any = {
  ...admin, employeeId: 'emp-1', companyId: 'co-1', isPlatform: false,
  roles: ['Manager'], rights: [],
};

function fakeDb(handler: (sql: string, params: any[]) => any[] | undefined) {
  const writes: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const q = sql.replace(/\s+/g, ' ');
    if (/^(INSERT|UPDATE|DELETE)/.test(q.trim())) writes.push({ sql: q, params });
    return { rows: handler(q, params) ?? [] };
  };
  const client: any = { query: jest.fn(run) };
  const db: any = {
    platformQuery: jest.fn(async (sql: string, params: any[] = []) => (await run(sql, params)).rows),
    withTransaction: jest.fn(async (work: any) => work(client)),
  };
  const audit: any = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  return { db, audit, writes, client };
}

describe('support tickets — transitions and SLA age', () => {
  it('transition map: resolved only closes, closed is terminal', () => {
    expect(TICKET_TRANSITIONS.open).toContain('in_progress');
    expect(TICKET_TRANSITIONS.waiting).toContain('resolved');
    expect(TICKET_TRANSITIONS.resolved).toEqual(['closed']);
    expect(TICKET_TRANSITIONS.closed).toEqual([]);
  });

  it('age/SLA: urgent breaches after 4h while open, never once resolved', () => {
    const created = new Date('2026-12-20T00:00:00Z');
    const later = new Date('2026-12-20T05:30:00Z');
    expect(ticketAge(created, 'urgent', 'open', later))
      .toEqual({ ageHours: 5.5, slaTargetHours: 4, slaBreached: true });
    expect(ticketAge(created, 'urgent', 'resolved', later).slaBreached).toBe(false);
    expect(ticketAge(created, 'low', 'open', later))
      .toEqual({ ageHours: 5.5, slaTargetHours: 72, slaBreached: false });
  });

  function ticketService(status: string) {
    const { db, audit, writes } = fakeDb((q) => {
      if (q.includes('FROM admin_support_tickets WHERE id = $1 AND deleted_at IS NULL FOR UPDATE')) {
        return [{ status, company_id: 'co-1', first_response_at: null }];
      }
      if (q.startsWith('UPDATE admin_support_tickets')) {
        return [{ id: 't-1', status: 'open', reopened_count: 1 }];
      }
      if (q.startsWith('INSERT INTO admin_support_ticket_replies')) return [{ id: 'r-1' }];
      return undefined;
    });
    return { svc: new SupportTicketsService(db, audit), writes, audit };
  }

  it('setStatus allows open -> in_progress and stamps nothing extra', async () => {
    const { svc, writes } = ticketService('open');
    await svc.setStatus(admin, 't-1', 'in_progress');
    expect(writes.some((w) => w.sql.includes('SET status = $2') && w.params[1] === 'in_progress')).toBe(true);
  });

  it('setStatus blocks resolved -> in_progress and closed -> open (reopen only)', async () => {
    await expect(ticketService('resolved').svc.setStatus(admin, 't-1', 'in_progress'))
      .rejects.toThrow(/reopened/);
    await expect(ticketService('closed').svc.setStatus(admin, 't-1', 'open'))
      .rejects.toThrow(/reopened/);
  });

  it('reopen works from closed, clears stamps, counts the reopen', async () => {
    const { svc, writes } = ticketService('closed');
    const res = await svc.reopen(admin, 't-1');
    expect(res.status).toBe('open');
    const w = writes.find((x) => x.sql.includes("status = 'open'"));
    expect(w?.sql).toContain('resolved_at = NULL');
    expect(w?.sql).toContain('reopened_count = reopened_count + 1');
  });

  it('reopen blocks a ticket that is still open', async () => {
    await expect(ticketService('open').svc.reopen(admin, 't-1'))
      .rejects.toThrow(/Only a resolved or closed/);
  });

  it('reply on a closed ticket is blocked; internal note does not set first response', async () => {
    await expect(ticketService('closed').svc.reply(admin, 't-1', { body: 'hello' }))
      .rejects.toThrow(/closed/);
    const { svc, writes } = ticketService('open');
    await svc.reply(admin, 't-1', { body: 'checking', isInternalNote: true });
    expect(writes.some((w) => w.sql.includes('first_response_at = now()'))).toBe(false);
    const again = ticketService('open');
    await again.svc.reply(admin, 't-1', { body: 'we are on it' });
    expect(again.writes.some((w) => w.sql.includes('first_response_at = now()'))).toBe(true);
  });

  it('create validates typed contacts before any write', async () => {
    const { svc, writes } = ticketService('open');
    await expect(svc.create(admin, {
      companyId: 'co-1', reportedByName: 'Waqar', reportedByPhone: '12345',
      subject: 'Cannot save', description: 'Save fails',
    })).rejects.toThrow(/Phone must be/);
    await expect(svc.create(admin, {
      companyId: 'co-1', reportedByName: 'Waqar', reportedByEmail: 'not-an-email',
      subject: 'Cannot save', description: 'Save fails',
    })).rejects.toThrow(/Email must be/);
    expect(writes).toHaveLength(0);
  });

  it('non-platform users are refused everywhere', async () => {
    const { svc } = ticketService('open');
    await expect(svc.list(companyUser)).rejects.toThrow(/SaaS admin only/);
    await expect(svc.reopen(companyUser, 't-1')).rejects.toThrow(/SaaS admin only/);
  });
});

describe('announcements — audience resolution and read counts', () => {
  const companies = [
    { id: 'co-1', planIds: ['plan-basic'] },
    { id: 'co-2', planIds: ['plan-medium', 'plan-basic'] },
    { id: 'co-3', planIds: [] },
  ];

  it('all / selected_companies / selected_plans resolve exactly', () => {
    expect(resolveAudience('all', [], [], companies)).toEqual(['co-1', 'co-2', 'co-3']);
    expect(resolveAudience('selected_companies', ['co-3'], [], companies)).toEqual(['co-3']);
    expect(resolveAudience('selected_plans', [], ['plan-basic'], companies)).toEqual(['co-1', 'co-2']);
    expect(resolveAudience('selected_plans', [], ['plan-enterprise'], companies)).toEqual([]);
    expect(companyInAudience('selected_plans', [], ['plan-medium'], companies[1])).toBe(true);
    expect(companyInAudience('selected_plans', [], ['plan-medium'], companies[2])).toBe(false);
  });

  it('read counts are company-level and ignore reads outside the audience', () => {
    const counts = readCounts(['co-1', 'co-2'], [
      { company_id: 'co-1', employee_id: 'e-1' },
      { company_id: 'co-1', employee_id: 'e-2' },
      { company_id: 'co-9', employee_id: 'e-3' },
    ]);
    expect(counts).toEqual({
      audienceCompanies: 2, readCompanies: 1, unreadCompanies: 1, readUsers: 2,
    });
  });

  function announcementService(opts: { readInsert?: boolean } = {}) {
    const { db, audit, writes } = fakeDb((q) => {
      if (q.includes('FROM companies c')) {
        return [
          { id: 'co-1', name: 'One Jewellers', plan_ids: ['plan-basic'] },
          { id: 'co-2', name: 'Two Jewellers', plan_ids: ['plan-medium'] },
        ];
      }
      if (q.includes('FROM admin_announcements a') && q.includes('read_at')) {
        return [
          { id: 'a-all', title: 'All', body: 'b', audience: 'all', company_ids: [], plan_ids: [], priority: 'normal', read_at: null },
          { id: 'a-plan', title: 'Basic only', body: 'b', audience: 'selected_plans', company_ids: [], plan_ids: ['plan-basic'], priority: 'important', read_at: null },
          { id: 'a-other', title: 'Medium only', body: 'b', audience: 'selected_plans', company_ids: [], plan_ids: ['plan-medium'], priority: 'normal', read_at: null },
        ];
      }
      if (q.startsWith('INSERT INTO admin_announcement_reads')) {
        return opts.readInsert === false ? [] : [{ read_at: '2026-12-20T10:00:00Z' }];
      }
      if (q.includes('SELECT read_at FROM admin_announcement_reads')) {
        return [{ read_at: '2026-12-20T09:00:00Z' }];
      }
      return undefined;
    });
    return { svc: new AnnouncementsService(db, audit), writes, audit };
  }

  it('company-facing list carries only its audience; platform gets []', async () => {
    const { svc } = announcementService();
    const mine = await svc.activeForCompany(companyUser);
    expect(mine.map((a: any) => a.id)).toEqual(['a-all', 'a-plan']);
    expect(mine[0]).not.toHaveProperty('company_ids');
    expect(await svc.activeForCompany(admin)).toEqual([]);
  });

  it('mark-read outside the audience is a 404, inside it is idempotent', async () => {
    const { svc } = announcementService();
    await expect(svc.markRead(companyUser, 'a-other')).rejects.toThrow(/not found/);
    const first = await svc.markRead(companyUser, 'a-all');
    expect(first.readAt).toBe('2026-12-20T10:00:00Z');
    const again = announcementService({ readInsert: false });
    const second = await again.svc.markRead(companyUser, 'a-all');
    expect(second.readAt).toBe('2026-12-20T09:00:00Z'); // first read stands
    await expect(svc.markRead(admin, 'a-all')).rejects.toThrow(/Company accounts only/);
  });

  it('create validation: selected audience needs targets, end after start', async () => {
    const { svc, writes } = announcementService();
    await expect(svc.create(admin, {
      title: 'Maintenance', body: 'Down Sunday', audience: 'selected_companies', companyIds: [],
    })).rejects.toThrow(/at least one company/);
    await expect(svc.create(admin, {
      title: 'Maintenance', body: 'Down Sunday', audience: 'selected_plans', planIds: [],
    })).rejects.toThrow(/at least one plan/);
    await expect(svc.create(admin, {
      title: 'Maintenance', body: 'Down Sunday',
      startsAt: '2026-12-21T00:00:00Z', endsAt: '2026-12-20T00:00:00Z',
    })).rejects.toThrow(/end must be after the start/);
    expect(writes).toHaveLength(0);
  });

  it('non-platform users cannot work the admin surface', async () => {
    const { svc } = announcementService();
    await expect(svc.list(companyUser)).rejects.toThrow(/SaaS admin only/);
    await expect(svc.reads(companyUser, 'a-all')).rejects.toThrow(/SaaS admin only/);
  });
});
