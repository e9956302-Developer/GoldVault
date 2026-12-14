import { DashboardService } from './dashboard.service';

/**
 * Tenant-isolation sweep (Lane C3): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so every dashboard count/total filters explicitly
 * on the caller's company_id — including the company-wide CRM counts, which
 * previously had no company filter at all. A foreign branch id yields zeros.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

describe('dashboard tenant isolation', () => {
  it('all eight branch-dashboard queries are company-scoped', async () => {
    const calls: { sql: string; params: any[] }[] = [];
    const db: any = {
      withTenant: jest.fn(async (_companyId: string, fn: any) => fn({
        query: async (sql: string, params: any[] = []) => {
          calls.push({ sql: sql.replace(/\s+/g, ' '), params });
          return { rows: [{ n: 0, amount: 0, cash: 0, gold: 0 }], rowCount: 1 };
        },
      })),
    };
    const out = await new DashboardService(db).branch(user, 'br-1');
    expect(out.branchId).toBe('br-1');
    expect(calls).toHaveLength(8);
    for (const call of calls) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
    }
    // The two company-wide CRM counts were previously unscoped.
    const followups = calls.find((c) => c.sql.includes('party_balances'))!;
    expect(followups.sql).toContain('p.company_id = $1');
    expect(followups.sql).toContain('b.company_id = $1');
    const occasions = calls.find((c) => c.sql.includes('birthday'))!;
    expect(occasions.sql).toContain('company_id = $1');
    // Counter movements subquery is gated too, not just the session head.
    const inHand = calls.find((c) => c.sql.includes('counter_sessions'))!;
    expect(inHand.sql).toContain('FROM counter_movements WHERE company_id = $2');
    expect(inHand.sql).toContain('s.company_id = $2');
  });
});
