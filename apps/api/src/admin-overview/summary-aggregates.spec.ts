import { ForbiddenException } from '@nestjs/common';
import { AdminOverviewService, DELETED_ENTITIES } from './admin-overview.service';
import { PaymentsService } from '../payments/payments.service';
import { TrialRequestsService } from '../trial-requests/trial-requests.service';
import { PartiesService } from '../parties/parties.service';
import { ProductsService } from '../products/products.service';
import { ModulesService } from '../modules/modules.service';

/**
 * Summary-strip server aggregates (owner go-ahead 11 Dec 2026): every
 * figure the Existing-tab strips could not compute from capped loaded
 * rows now comes from a server aggregate. Scripted fake DB — these tests
 * pin the endpoint shapes, the platform/tenant guards, and that the SQL
 * aggregates the whole set (no LIMIT) with the strip's definitions.
 */

const platform: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};
const tenant: any = { ...platform, companyId: 'co-1', branchId: 'br-1', isPlatform: false, roles: ['Owner'] };

function fakeDb(handler: (sql: string, params: any[]) => any[]) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    calls.push({ sql: sql.replace(/\s+/g, ' '), params });
    return handler(sql.replace(/\s+/g, ' '), params);
  };
  return {
    calls,
    platformQuery: jest.fn(run),
    withTenant: jest.fn(async (_companyId: string, fn: any) =>
      fn({ query: async (sql: string, params: any[] = []) => ({ rows: await run(sql, params) }) })),
  };
}

describe('summary aggregates', () => {
  it('companies list rows carry trial_ends_on + trial_ending_7d, platform only', async () => {
    const db = fakeDb(() => [{ id: 'co-1', trial_ends_on: '2026-12-15', trial_ending_7d: true }]);
    const svc = new ModulesService(db as any, {} as any, {} as any, {} as any);
    const rows: any = await svc.listCompanies(platform);
    expect(rows[0].trial_ends_on).toBe('2026-12-15');
    expect(rows[0].trial_ending_7d).toBe(true);
    const sql = db.calls[0].sql;
    expect(sql).toContain("bs.status = 'trialing'");
    expect(sql).toContain('MIN(COALESCE(bs.trial_ends_on, bs.current_period_end))');
    expect(sql).toContain('>= CURRENT_DATE'); // passed trials derive to active, excluded
    await expect(svc.listCompanies(tenant)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('parties summary aggregates whole tenant set, receivable/payable split by sign', async () => {
    const row = { total: 600, customers: 400, vendors: 250, deleted: 3, receivable_gold: '10.500', receivable_amount: '1250.00', payable_gold: '4.000', payable_amount: '500.00' };
    const db = fakeDb(() => [row]);
    const svc = new PartiesService(db as any, {} as any, {} as any);
    await expect(svc.summary(tenant)).resolves.toEqual(row);
    expect(db.withTenant).toHaveBeenCalledWith('co-1', expect.any(Function));
    const sql = db.calls[0].sql;
    expect(sql).toContain('b.gold_balance > 0');
    expect(sql).toContain('b.gold_balance < 0');
    expect(sql).not.toContain('LIMIT');
  });

  it('products summary includes tagged_in_stock from stock_items', async () => {
    const row = { products: 700, deleted: 2, categories: 11, stock_qty: '120.000', stock_weight: '900.500', tagged_in_stock: 45 };
    const db = fakeDb(() => [row]);
    const svc = new ProductsService(db as any, {} as any);
    await expect(svc.summary(tenant)).resolves.toEqual(row);
    const sql = db.calls[0].sql;
    expect(sql).toContain("FROM stock_items WHERE company_id = $1 AND deleted_at IS NULL AND status = 'in_stock'");
    expect(sql).not.toContain('LIMIT');
  });

  it('login-logs summary is platform-only with DB day boundary', async () => {
    const row = { total: 9000, failed_today: 4, signed_in_today: 30, accounts_today: 12 };
    const db = fakeDb(() => [row]);
    const svc = new AdminOverviewService(db as any, {} as any);
    await expect(svc.loginLogsSummary(platform)).resolves.toEqual(row);
    expect(db.calls[0].sql).toContain('created_at::date = CURRENT_DATE');
    expect(db.calls[0].sql).not.toContain('LIMIT');
    await expect(svc.loginLogsSummary(tenant)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('deleted summary covers every allowlisted entity and sums totals', async () => {
    const db = fakeDb(() => [{ total: 2, today: 1, week: 2, reason: 1 }]);
    const svc = new AdminOverviewService(db as any, {} as any);
    const out = await svc.deletedSummary(platform);
    const n = Object.keys(DELETED_ENTITIES).length;
    expect(Object.keys(out.by_type).sort()).toEqual(Object.keys(DELETED_ENTITIES).sort());
    expect(out.total).toBe(2 * n);
    expect(out.deleted_today).toBe(n);
    expect(out.deleted_this_week).toBe(2 * n);
    expect(out.with_reason).toBe(n);
    for (const call of db.calls) expect(call.sql).not.toContain('LIMIT');
    await expect(svc.deletedSummary(tenant)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('payments summary matches strip definitions (reviewed_at month, payable overdue)', async () => {
    const db = fakeDb((sql) =>
      sql.includes('subscription_invoices')
        ? [{ overdue_count: 3, overdue_amount: '7500.00' }]
        : [{ pending: 2, pending_amount: '4000.00', rejected: 1, verified_month_amount: '12000.00' }]);
    const svc = new PaymentsService(db as any, {} as any, {} as any);
    await expect(svc.paymentsSummary(platform)).resolves.toEqual({
      pending: 2, pending_amount: '4000.00', rejected: 1,
      verified_month_amount: '12000.00', overdue_count: 3, overdue_amount: '7500.00',
    });
    expect(db.calls[0].sql).toContain('COALESCE(reviewed_at::date, paid_on)');
    expect(db.calls[1].sql).toContain("status IN ('unpaid', 'part_paid', 'overdue')");
    expect(db.calls[1].sql).toContain('due_date < CURRENT_DATE');
    await expect(svc.paymentsSummary(tenant)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('trial-requests summary returns status counts, platform only', async () => {
    const row = { total: 20, new: 5, contacted: 6, converted: 7, dismissed: 2, deleted: 1 };
    const db = fakeDb(() => [row]);
    const svc = new TrialRequestsService(db as any, {} as any, {} as any, {} as any);
    await expect(svc.summary(platform)).resolves.toEqual(row);
    await expect(svc.summary(tenant)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
