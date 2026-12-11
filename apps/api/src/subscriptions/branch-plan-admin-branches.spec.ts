import { BranchPlanService } from './branch-plan.service';

/**
 * SaaS Admin Branches page, Batch 1 (plan 11 Dec 2026): delete guard
 * rails, delete-suspends-subscription, restore-stays-suspended, and the
 * first-branch package default on branch creation — against a scripted
 * fake client, every write captured.
 */

const actor: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function makeService(opts: {
  otherBranches?: number;
  openSessions?: number;
  subStatus?: string | null;
  firstBranchPlanId?: string | null;
  companyDefaultPlanId?: string | null;
  branchDeleted?: boolean;
} = {}) {
  const writes: { sql: string; params: any[] }[] = [];
  const branchRow = {
    id: 'branch-2', company_id: 'co-1', name: 'City Branch', code: 'CB-002',
    is_active: true, is_opened: true, company_name: 'Test Jewellers',
    deleted_at: opts.branchDeleted ? new Date() : null,
    delete_reason: opts.branchDeleted ? 'closed down' : null,
  };
  const client: any = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      const q = sql.replace(/\s+/g, ' ');
      // createBranchForCompany
      if (q.includes('FROM companies WHERE id = $1 AND deleted_at IS NULL FOR UPDATE')) {
        return { rows: [{ id: 'co-1', default_plan_id: opts.companyDefaultPlanId ?? null }] };
      }
      if (q.includes('SELECT bs.plan_id FROM branches b')) {
        return { rows: [{ plan_id: opts.firstBranchPlanId ?? null }] };
      }
      if (q.includes('SELECT default_plan_id FROM companies')) {
        return { rows: [{ default_plan_id: opts.companyDefaultPlanId ?? null }] };
      }
      if (q.includes('INSERT INTO branches')) return { rows: [{ id: 'branch-new' }] };
      if (q.includes('FROM print_templates')) return { rows: [{ id: 'tpl-1' }] }; // already seeded
      // assignBranchPlanTx (for the create-default tests)
      if (q.includes('FROM branches b JOIN companies')) {
        return { rows: [{ id: 'branch-new', company_id: 'co-1', name: 'New Branch', code: 'NB-003', company_name: 'Test Jewellers' }] };
      }
      if (q.includes('SELECT id, status FROM branch_subscriptions')) {
        return { rows: opts.subStatus === null ? [] : [{ id: 'bs-2', status: opts.subStatus ?? 'active' }] };
      }
      if (q.includes('FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL FOR UPDATE')) {
        return { rows: [] };
      }
      if (q.includes('SELECT 1 FROM branch_subscriptions WHERE branch_id')) return { rows: [] };
      if (q.includes('FROM subscription_plans WHERE id')) {
        return {
          rows: [{
            id: params[0], name: `Plan ${params[0]}`, duration_months: 1, price: '4000',
            branch_limit: null, employee_limit: 20, counter_limit: 2,
            trial_days: 14, grace_days: 7, feature_flags: {}, is_active: true,
          }],
        };
      }
      if (q.includes('FROM plan_modules') || q.includes('FROM plan_pages')) return { rows: [] };
      if (q.includes('FROM company_subscriptions WHERE company_id')) return { rows: [{ id: 'cs-1' }] };
      if (q.includes('INSERT INTO branch_subscriptions')) {
        writes.push({ sql: q, params });
        return { rows: [{ id: 'bs-new', branch_id: 'branch-new', snapshot: JSON.parse(params[4]) }] };
      }
      if (q.includes('INSERT INTO platform_counters')) return { rows: [{ next_value: 3 }] };
      if (q.includes('INSERT INTO subscription_invoices')) { writes.push({ sql: q, params }); return { rows: [{ id: 'inv-1' }] }; }
      // admin branch load / guards
      if (q.includes('FROM branches b JOIN companies c')) return { rows: [branchRow] };
      if (q.includes('COUNT(*)::int AS n FROM branches')) return { rows: [{ n: opts.otherBranches ?? 1 }] };
      if (q.includes('COUNT(*)::int AS n FROM counter_sessions')) return { rows: [{ n: opts.openSessions ?? 0 }] };
      if (q.includes('SELECT status FROM branch_subscriptions')) {
        return { rows: opts.subStatus === null ? [] : [{ status: opts.subStatus ?? 'suspended' }] };
      }
      writes.push({ sql: q, params });
      return { rows: [] };
    }),
  };
  const db: any = {
    withTransaction: async (work: any) => work(client),
    platformQuery: async () => [],
  };
  const audit: any = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  const notifications: any = {
    notify: jest.fn(async () => [{ id: 'note-1' }]),
    emit: jest.fn(async () => undefined),
  };
  const service = new BranchPlanService(db, audit, notifications);
  return { service, writes, audit, notifications };
}

describe('BranchPlanService.deleteAdminBranch guard rails', () => {
  it("refuses deleting the company's last remaining branch", async () => {
    const { service, writes } = makeService({ otherBranches: 0 });
    await expect(service.deleteAdminBranch(actor, 'branch-2', 'closing'))
      .rejects.toThrow(/must keep at least one branch/);
    expect(writes.some((w) => w.sql.includes('UPDATE branches SET deleted_at'))).toBe(false);
  });

  it('refuses deleting a branch with an open counter session', async () => {
    const { service, writes } = makeService({ openSessions: 2 });
    await expect(service.deleteAdminBranch(actor, 'branch-2', 'closing'))
      .rejects.toThrow(/2 open counter session/);
    expect(writes.some((w) => w.sql.includes('UPDATE branches SET deleted_at'))).toBe(false);
  });

  it('requires a reason', async () => {
    const { service } = makeService({});
    await expect(service.deleteAdminBranch(actor, 'branch-2', '  ')).rejects.toThrow(/reason is required/);
  });

  it('non-platform actors cannot delete branches', async () => {
    const { service } = makeService({});
    await expect(service.deleteAdminBranch({ ...actor, isPlatform: false }, 'branch-2', 'x'))
      .rejects.toThrow(/SaaS Admin only/);
  });
});

describe('BranchPlanService delete/restore subscription behaviour', () => {
  it('delete soft-deletes, suspends the subscription, audits and notifies company admins', async () => {
    const { service, writes, audit, notifications } = makeService({ subStatus: 'active' });
    const result = await service.deleteAdminBranch(actor, 'branch-2', 'branch closed down');
    expect(result).toEqual({ id: 'branch-2', deleted: true, subscriptionStatus: 'suspended' });
    expect(writes.some((w) => w.sql.includes("UPDATE branch_subscriptions SET status = 'suspended'"))).toBe(true);
    const del = writes.find((w) => w.sql.includes('UPDATE branches SET deleted_at = now()'));
    expect(del?.params).toEqual(['branch-2', 'admin-1', 'branch closed down']);
    const actions = audit.log.mock.calls.map((c: any[]) => `${c[1].entityTable}:${c[1].action}`);
    expect(actions).toContain('branch_subscriptions:suspend');
    expect(actions).toContain('branches:delete');
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(), 'branch_deleted',
      expect.objectContaining({ companyId: 'co-1', branchId: 'branch-2' }),
    );
    expect(notifications.emit).toHaveBeenCalled();
  });

  it('delete leaves a cancelled subscription cancelled', async () => {
    const { service, writes } = makeService({ subStatus: 'cancelled' });
    const result = await service.deleteAdminBranch(actor, 'branch-2', 'gone');
    expect(result.subscriptionStatus).toBe('cancelled');
    expect(writes.some((w) => w.sql.includes("SET status = 'suspended'"))).toBe(false);
  });

  it('restore clears the delete fields and leaves the subscription suspended', async () => {
    const { service, writes, audit } = makeService({ branchDeleted: true, subStatus: 'suspended' });
    const result = await service.restoreAdminBranch(actor, 'branch-2');
    expect(result).toEqual({ id: 'branch-2', restored: true, subscriptionStatus: 'suspended' });
    expect(writes.some((w) => w.sql.includes('UPDATE branches SET deleted_at = NULL'))).toBe(true);
    expect(writes.some((w) => w.sql.includes('UPDATE branch_subscriptions'))).toBe(false);
    expect(audit.log.mock.calls[0][1].action).toBe('restore');
  });
});

describe('BranchPlanService.createBranchForCompany package default', () => {
  const assignedPlanId = (writes: { sql: string; params: any[] }[]) =>
    writes.find((w) => w.sql.includes('INSERT INTO branch_subscriptions'))?.params[3];

  it("defaults to the first branch's current package when planId is omitted", async () => {
    const { service, writes } = makeService({
      firstBranchPlanId: 'plan-first', companyDefaultPlanId: 'plan-default',
    });
    const result = await service.createBranchForCompany(actor, 'co-1', { name: 'New Branch', code: 'NB-003' });
    expect(assignedPlanId(writes)).toBe('plan-first');
    expect(result.subscription?.planName).toBe('Plan plan-first');
  });

  it('falls back to the company default plan when the first branch has none', async () => {
    const { service, writes } = makeService({
      firstBranchPlanId: null, companyDefaultPlanId: 'plan-default',
    });
    await service.createBranchForCompany(actor, 'co-1', { name: 'New Branch', code: 'NB-003' });
    expect(assignedPlanId(writes)).toBe('plan-default');
  });

  it('explicit planId wins over both defaults', async () => {
    const { service, writes } = makeService({
      firstBranchPlanId: 'plan-first', companyDefaultPlanId: 'plan-default',
    });
    await service.createBranchForCompany(actor, 'co-1', { name: 'New Branch', code: 'NB-003', planId: 'plan-chosen' });
    expect(assignedPlanId(writes)).toBe('plan-chosen');
  });

  it('grandfathered company (no first-branch plan, no default) creates without a subscription', async () => {
    const { service, writes } = makeService({ firstBranchPlanId: null, companyDefaultPlanId: null });
    const result = await service.createBranchForCompany(actor, 'co-1', { name: 'New Branch', code: 'NB-003' });
    expect(result.subscription).toBeNull();
    expect(assignedPlanId(writes)).toBeUndefined();
  });
});
