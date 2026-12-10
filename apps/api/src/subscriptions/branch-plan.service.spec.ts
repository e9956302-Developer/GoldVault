import { BranchPlanService } from './branch-plan.service';

/**
 * Assign/change/renew invoice maths against a scripted fake client:
 * the SQL is routed by substring and every write is captured, so the
 * amounts that WOULD be invoiced are asserted exactly.
 */

const actor: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function makeService(opts: {
  current?: any;
  everHad?: boolean;
  plan?: any;
  companySub?: any;
}) {
  const writes: { sql: string; params: any[] }[] = [];
  const plan = opts.plan ?? {
    id: 'plan-medium', name: 'Medium', duration_months: 1, price: '4000',
    branch_limit: 3, employee_limit: 20, counter_limit: 2,
    trial_days: 14, grace_days: 7, feature_flags: {}, is_active: true,
  };
  const client: any = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      const q = sql.replace(/\s+/g, ' ');
      if (q.includes('FROM branches b JOIN companies')) {
        return { rows: [{ id: 'branch-1', company_id: 'co-1', name: 'Main Branch', code: 'MB-001', company_name: 'Test Jewellers' }] };
      }
      if (q.includes('FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL FOR UPDATE')) {
        return { rows: opts.current ? [opts.current] : [] };
      }
      if (q.includes('SELECT 1 FROM branch_subscriptions WHERE branch_id')) {
        return { rows: opts.everHad || opts.current ? [{ '?column?': 1 }] : [] };
      }
      if (q.includes('FROM subscription_plans WHERE id')) return { rows: [plan] };
      if (q.includes('FROM plan_modules')) return { rows: [{ module_key: 'gold_cast' }, { module_key: 'workshop' }] };
      if (q.includes('FROM plan_pages')) return { rows: [{ page_key: 'gold_cast' }] };
      if (q.includes('FROM company_subscriptions WHERE company_id')) {
        return { rows: opts.companySub === null ? [] : [opts.companySub ?? { id: 'cs-1' }] };
      }
      if (q.includes('INSERT INTO company_subscriptions')) return { rows: [{ id: 'cs-new' }] };
      if (q.includes('UPDATE branch_subscriptions') && q.includes('RETURNING')) {
        writes.push({ sql: q, params });
        return { rows: [{ id: opts.current.id, branch_id: 'branch-1', snapshot: JSON.parse(params[3]) }] };
      }
      if (q.includes('INSERT INTO branch_subscriptions')) {
        writes.push({ sql: q, params });
        return { rows: [{ id: 'bs-new', branch_id: 'branch-1', snapshot: JSON.parse(params[4]) }] };
      }
      if (q.includes('INSERT INTO platform_counters')) return { rows: [{ next_value: 7 }] };
      if (q.includes('INSERT INTO subscription_invoices')) {
        writes.push({ sql: q, params });
        return { rows: [{ id: 'inv-1' }] };
      }
      if (q.includes("snapshot->'pages'") && q.includes('SELECT 1')) return { rows: [] };
      writes.push({ sql: q, params });
      return { rows: [] };
    }),
  };
  const db: any = {
    withTransaction: async (work: any) => work(client),
    platformQuery: async () => [],
  };
  const audit: any = { log: jest.fn(async () => undefined) };
  const notifications: any = {
    notify: jest.fn(async () => []),
    emit: jest.fn(async () => undefined),
  };
  const service = new BranchPlanService(db, audit, notifications);
  const invoiceWrite = () => writes.find((w) => w.sql.includes('INSERT INTO subscription_invoices'));
  return { service, writes, invoiceWrite, audit, notifications };
}

const today = new Date().toISOString().slice(0, 10);
const inDays = (n: number) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe('BranchPlanService.assignBranchPlan', () => {
  it('first assign: full price invoice, trial status, branch-linked', async () => {
    const { service, invoiceWrite } = makeService({});
    const result = await service.assignBranchPlan(actor, 'branch-1', 'plan-medium');
    expect(result.price).toBe(4000);
    expect(result.credit).toBe(0);
    expect(result.total).toBe(4000);
    expect(result.invoice?.invoiceNo).toMatch(/^INV-\d{4}-000007$/);
    const inv = invoiceWrite();
    expect(inv?.params[2]).toBe('bs-new'); // branch_subscription_id
    expect(inv?.params[6]).toBe(4000); // amount = full plan price
    expect(inv?.params[7]).toBe(0); // adjustment
    expect(inv?.params[12]).toBe('unpaid');
  });

  it('mid-period change: pro-rata credit rides the adjustment column', async () => {
    // Running period started 15 days ago, ends in 15 days, old price 3000
    // over 30 days -> 15 unused days x Rs 100 = Rs 1500 credit.
    const current = {
      id: 'bs-1', status: 'active', plan_id: 'plan-basic',
      starts_on: inDays(-15), current_period_start: inDays(-15), current_period_end: inDays(15),
      snapshot: { plan_name: 'Basic — Option 1', price: '3000', modules: ['gold_cast'], pages: ['gold_cast'] },
    };
    const { service, invoiceWrite, audit } = makeService({ current });
    const result = await service.assignBranchPlan(actor, 'branch-1', 'plan-medium');
    expect(result.credit).toBe(1500);
    expect(result.total).toBe(2500);
    expect(result.periodStart).toBe(today);
    const inv = invoiceWrite();
    expect(inv?.params[6]).toBe(4000);
    expect(inv?.params[7]).toBe(-1500);
    expect(String(inv?.params[8])).toContain('Pro-rata credit');
    expect(audit.log.mock.calls[0][1].action).toBe('change_plan');
    expect(audit.log.mock.calls[0][1].oldValue).toBe('Basic — Option 1');
  });

  it('credit larger than the new price floors the invoice at zero', async () => {
    const current = {
      id: 'bs-1', status: 'active', plan_id: 'plan-enterprise',
      starts_on: inDays(-1), current_period_start: inDays(-1), current_period_end: inDays(29),
      snapshot: { plan_name: 'Enterprise', price: '6000', modules: [], pages: [] },
    };
    const { service, invoiceWrite } = makeService({
      current,
      plan: {
        id: 'plan-basic', name: 'Basic — Option 1', duration_months: 1, price: '2500',
        branch_limit: 1, employee_limit: 5, counter_limit: 1,
        trial_days: 14, grace_days: 7, feature_flags: {}, is_active: true,
      },
    });
    const result = await service.assignBranchPlan(actor, 'branch-1', 'plan-basic');
    expect(result.total).toBe(0);
    const inv = invoiceWrite();
    expect(inv?.params[7]).toBe(-2500); // adjustment capped at the price
    expect(inv?.params[12]).toBe('paid'); // nothing outstanding
  });

  it('renew extends from period end at full price, no credit', async () => {
    const current = {
      id: 'bs-1', status: 'active', plan_id: 'plan-medium',
      starts_on: inDays(-20), current_period_start: inDays(-20), current_period_end: inDays(10),
      snapshot: { plan_name: 'Medium', price: '4000', modules: ['gold_cast'], pages: ['gold_cast'] },
    };
    const { service } = makeService({ current });
    const result = await service.renewBranch(actor, 'branch-1');
    expect(result.credit).toBe(0);
    expect(result.total).toBe(4000);
    expect(result.periodStart).toBe(inDays(10));
  });

  it('renew without a subscription is refused with guidance', async () => {
    const { service } = makeService({});
    await expect(service.renewBranch(actor, 'branch-1')).rejects.toThrow(/assign a plan first/);
  });

  it('non-platform actors cannot assign plans', async () => {
    const { service } = makeService({});
    await expect(
      service.assignBranchPlan({ ...actor, isPlatform: false }, 'branch-1', 'plan-medium'),
    ).rejects.toThrow(/SaaS Admin only/);
  });
});
