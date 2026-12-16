import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { DELETED_ENTITIES } from '../admin-overview/admin-overview.service';
import { SharingService } from '../sharing/sharing.service';
import { TrialRequestsService } from '../trial-requests/trial-requests.service';

/**
 * Full-audit Lane C (Lists/Posting/UI/Isolation) regressions:
 *  1. Audit-log filter lists cover every entity_table/action the API
 *     writes (they named two non-existent tables and missed most).
 *  2. Mutations that were silent now audit in-transaction: payroll
 *     line edits, sharing settings/grants, trial-request lifecycle.
 *  3. Deleted-records console covers every soft-deletable master, so
 *     its "Total deleted" is truthful; web picker matches the API.
 *  4. sales_lines draft-edit delete is company-scoped like every
 *     other module's line delete.
 *  5. UI: single-row actions only on Categories + Products;
 *     dashboard trend colours use theme tokens (dark mode).
 */

const apiSrc = join(__dirname, '..');
const webApp = join(__dirname, '..', '..', '..', 'web', 'src', 'app');

function serviceSources(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.service.ts')) out.push(readFileSync(p, 'utf8'));
    }
  };
  walk(apiSrc);
  return out.join('\n');
}

const platform: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string) => any[] = () => [{ id: 'x-1', status: 'contacted', notes: null }]) {
  const calls: string[] = [];
  const client = {
    query: async (sql: string) => {
      calls.push(sql.replace(/\s+/g, ' '));
      const rows = handler(sql);
      return { rows, rowCount: rows.length };
    },
  };
  return {
    calls,
    platformQuery: jest.fn(async (sql: string) => { calls.push(sql.replace(/\s+/g, ' ')); return handler(sql); }),
    withTenant: jest.fn(async (_c: string, fn: any) => fn(client)),
    withTransaction: jest.fn(async (fn: any) => fn(client)),
  };
}

describe('Lane C audit coverage', () => {
  it('audit-log page filters cover every entity_table and action written by services', () => {
    const src = serviceSources();
    const page = readFileSync(join(webApp, '(shell)', 'company', 'audit-log', 'page.tsx'), 'utf8');
    const entities = new Set<string>();
    for (const m of src.matchAll(/(?:entityTable:|ctx\(user,|auditCtx\(user,)\s*'([a-z_]+)'/g)) entities.add(m[1]);
    // Written via a table variable (expenses engine).
    entities.add('expense_documents');
    entities.add('gold_expense_documents');
    for (const e of entities) expect(page).toContain(`'${e}'`);
    const actions = new Set<string>();
    for (const m of src.matchAll(/action:\s*(?:[^'\n]*\?\s*)?'([a-z_]+)'/g)) actions.add(m[1]);
    for (const m of src.matchAll(/action:\s*[^'\n]*:\s*'([a-z_]+)'/g)) actions.add(m[1]);
    actions.delete('view'); // hr requireSalaryAction union, not an audit action
    for (const a of actions) expect(page).toContain(`'${a}'`);
    // Stale names that never appear in audit_log.
    expect(page).not.toContain("'gold_conversion_documents'");
    expect(page).not.toContain("'inter_branch_documents'");
    expect(page).not.toContain("'finalise'");
  });

  it('payroll line edits audit in the same transaction', () => {
    const src = readFileSync(join(apiSrc, 'payroll', 'payroll.service.ts'), 'utf8');
    const updateLines = src.slice(src.indexOf('async updateLines'), src.indexOf('async finalise'));
    expect(updateLines).toContain('this.audit.log');
    expect(updateLines).toContain("action: 'edit'");
  });

  it('trial-request update/delete/restore write audit entries', async () => {
    const audit = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
    const svc = new TrialRequestsService(fakeDb() as any, audit as any, {} as any, {} as any);
    await svc.updateStatus(platform, 'tr-1', { status: 'contacted' });
    await svc.remove(platform, 'tr-1', 'duplicate request');
    await svc.restore(platform, 'tr-1');
    expect(audit.logDiff).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ entityTable: 'trial_requests', entityId: 'tr-1' }),
      expect.anything(), expect.anything(), ['status', 'notes']);
    const actions = audit.log.mock.calls.map((c: any) => c[1].action);
    expect(actions).toEqual(['delete', 'restore']);
  });

  it('sharing grant writes an audit entry against the target company', async () => {
    const audit = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
    const db = fakeDb(() => [{ id: 'co-9' }]);
    const svc = new SharingService(db as any, audit as any, {} as any);
    await svc.setGrant(platform, { companyId: 'co-9', canShareOut: false, canReceiveIn: false });
    expect(db.withTransaction).toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      companyId: 'co-9', entityTable: 'sharing_grants', action: 'edit',
    }));
  });

  it('sharing company settings audit the field diff', () => {
    const src = readFileSync(join(apiSrc, 'sharing', 'sharing.service.ts'), 'utf8');
    const settings = src.slice(src.indexOf('async updateCompanySettings'), src.indexOf('async flag'));
    expect(settings).toContain('withTransaction');
    expect(settings).toContain('audit.logDiff');
  });

  it('deleted console covers all soft-deletable masters and web picker matches', () => {
    for (const key of ['party_types', 'expense_types', 'roles', 'stock_items', 'print_templates', 'trial_requests']) {
      expect(DELETED_ENTITIES[key]).toBeDefined();
    }
    const page = readFileSync(join(webApp, '(shell)', 'admin', 'deleted', 'page.tsx'), 'utf8');
    for (const key of Object.keys(DELETED_ENTITIES)) {
      expect(page).toContain(`value: '${key}'`);
    }
  });

  it('sales_lines draft-edit delete is company-scoped', () => {
    const src = readFileSync(join(apiSrc, 'readymadesales', 'readymadesales.service.ts'), 'utf8');
    expect(src).not.toContain("DELETE FROM sales_lines WHERE document_id = $1'");
    expect(src).toContain('EXISTS (SELECT 1 FROM sales_documents d WHERE d.id = sales_lines.document_id AND d.company_id = $2)');
  });

  it('single-row actions only on Categories + Products; trend colours are tokens', () => {
    const partyTypes = readFileSync(join(webApp, '(shell)', 'party-types', 'page.tsx'), 'utf8');
    expect(partyTypes).not.toContain('gv-actions-single-row');
    for (const p of ['products/page.tsx', 'products/categories/page.tsx']) {
      expect(readFileSync(join(webApp, '(shell)', p), 'utf8')).toContain('gv-actions-single-row');
    }
    const dashboard = readFileSync(join(webApp, '(shell)', 'company', 'page.tsx'), 'utf8');
    expect(dashboard).not.toContain('#15803d');
    expect(dashboard).not.toContain('#b91c1c');
    expect(dashboard).toContain('var(--gv-ok)');
    expect(dashboard).toContain('var(--gv-danger)');
  });
});
