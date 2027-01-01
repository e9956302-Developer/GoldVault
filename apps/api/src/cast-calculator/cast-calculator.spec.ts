import { readFileSync } from 'fs';
import { join } from 'path';
import { CastCalculatorService } from './cast-calculator.service';
import {
  actionForRoute, assertPanelAccess, hasRight, RIGHT_MODULE,
} from '../auth/rights';

/**
 * Cast Calculator API lane (owner plan, 1 Jan 2027): rights/package
 * gate, branch scoping, all-errors validation, server recomputation,
 * filtered totals, soft delete/restore, audit, and the migration /
 * seed shape. No Postgres in the sandbox — SQL shape is asserted
 * against the fake client, as elsewhere in this suite.
 */

const ALL_RIGHTS = [
  'cast_calculator.view', 'cast_calculator.add', 'cast_calculator.edit',
  'cast_calculator.delete', 'cast_calculator.restore',
  'cast_calculator.print', 'cast_calculator.export',
];

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  homeBranchId: 'br-1', assignedBranches: [{ id: 'br-1', name: 'Main', code: '01', isPrimary: true }],
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: [...ALL_RIGHTS], revokedRights: [], modules: ['gold_cast'],
  pages: [], totpPending: false,
};

const ownerDto = {
  targetWeight: '200', targetPurityMode: 'carat', targetPurity: '21',
  note: 'Lot A',
  lines: [
    { weight: '50', purityMode: 'carat', purity: '18' },
    { weight: '60', purityMode: 'carat', purity: '19' },
    { weight: '40', purityMode: 'carat', purity: '22' },
  ],
};

const headerRow: any = {
  id: 'calc-1', company_id: 'co-1', branch_id: 'br-1', branch_name: 'Main Branch',
  employee_id: 'emp-1', employee_name: 'Waqar', note: 'Lot A',
  target_weight: '200.000', target_purity_mode: 'carat', target_purity: '21.000',
  created_at: '2027-01-01T10:00:00.000Z', updated_at: '2027-01-01T10:00:00.000Z',
  deleted_at: null, delete_reason: null,
};
const lineRows = ownerDto.lines.map((l, i) => ({
  id: `line-${i + 1}`, calculation_id: 'calc-1', line_no: i + 1,
  weight: `${l.weight}.000`, purity_mode: l.purityMode, purity: `${l.purity}.000`,
}));

function fakeDb(handler?: (sql: string, params: any[]) => any[] | undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    let rows = handler?.(flat, params);
    if (rows === undefined) {
      if (flat.includes('INSERT INTO cast_calculations')) rows = [{ id: 'calc-1' }];
      else if (flat.includes('UPDATE cast_calculations')) rows = [{ id: 'calc-1' }];
      else if (flat.includes('FROM cast_calculation_lines')) rows = lineRows;
      else if (flat.includes('COUNT(*)')) rows = [{
        count: 3, possible: 2, not_possible: 1,
        target_weight: '600.000', pure_to_add: '45.000', impurity_to_add: '5.000',
      }];
      else if (flat.includes('FROM cast_calculations')) rows = [headerRow];
      else rows = [];
    }
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  const audit = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  return { svc: new CastCalculatorService(db as any, audit as any), audit };
}

describe('cast calculator rights and panel gate', () => {
  it('family maps to the gold_cast package module', () => {
    expect(RIGHT_MODULE.cast_calculator).toBe('gold_cast');
    expect(hasRight(user, 'cast_calculator.view')).toBe(true);
    expect(hasRight({ ...user, modules: ['expenses'] }, 'cast_calculator.view')).toBe(false);
    expect(hasRight({ ...user, revokedRights: ['cast_calculator.view'] }, 'cast_calculator.view')).toBe(false);
  });

  it('route actions map to the family rights, export included', () => {
    expect(actionForRoute('GET', '/api/cast-calculator')).toBe('cast_calculator.view');
    expect(actionForRoute('GET', '/api/cast-calculator/export')).toBe('cast_calculator.export');
    expect(actionForRoute('GET', '/api/cast-calculator/abc')).toBe('cast_calculator.view');
    expect(actionForRoute('POST', '/api/cast-calculator')).toBe('cast_calculator.add');
    expect(actionForRoute('PUT', '/api/cast-calculator/abc')).toBe('cast_calculator.edit');
    expect(actionForRoute('DELETE', '/api/cast-calculator/abc')).toBe('cast_calculator.delete');
    expect(actionForRoute('POST', '/api/cast-calculator/abc/restore')).toBe('cast_calculator.restore');
  });

  it('Owner and SaaS Admin are refused at the panel gate', () => {
    const owner = { ...user, roles: ['Owner'], rights: ['*'] };
    expect(() => assertPanelAccess(owner, 'GET', '/api/cast-calculator')).toThrow(/do not run operations/);
    const platform = { ...user, isPlatform: true, roles: ['SaaS Admin'], rights: ['*'] };
    expect(() => assertPanelAccess(platform, 'GET', '/api/cast-calculator')).toThrow(/SaaS Admin/);
    expect(() => assertPanelAccess(user, 'GET', '/api/cast-calculator')).not.toThrow();
  });

  it('service refuses platform, owner, missing right and missing package', async () => {
    const { svc } = service(fakeDb());
    await expect(svc.create({ ...user, isPlatform: true }, ownerDto)).rejects.toThrow(/SaaS Admin/);
    await expect(svc.create({ ...user, roles: ['Owner'], rights: ['*'] }, ownerDto))
      .rejects.toThrow(/do not run operations/);
    await expect(svc.create({ ...user, rights: ['cast_calculator.view'] }, ownerDto))
      .rejects.toThrow(/cast_calculator\.add/);
    await expect(svc.list({ ...user, modules: ['expenses'] })).rejects.toThrow(/gold_cast/);
    await expect(svc.export({ ...user, rights: ['cast_calculator.view'] })).rejects.toThrow(/cast_calculator\.export/);
  });
});

describe('cast calculator service', () => {
  it("create recomputes the owner's example server-side and audits", async () => {
    const db = fakeDb();
    const { svc, audit } = service(db);
    const record = await svc.create(user, {
      ...ownerDto,
      // Client-sent results are never trusted.
      ...({ pureToAdd: '999', status: 'possible' } as any),
    });
    expect(record).toMatchObject({
      id: 'calc-1', companyId: 'co-1', branchId: 'br-1', branchName: 'Main Branch',
      employeeId: 'emp-1', employeeName: 'Waqar', note: 'Lot A',
      targetWeight: '200.000', targetCarat: '21.000', targetPoints: '84.000',
      availableWeight: '150.000', pureAvailable: '121.667',
      status: 'not_possible', reason: 'too_impure', shortage: '3.333',
      highestReachableCarat: '20.600', minimumFinalWeight: '226.667',
      minimumAddition: '76.667', minimumAdditionKind: 'pure',
      deletedAt: null, deleteReason: null,
    });
    expect(record.lines).toHaveLength(3);
    expect(record.lines[0]).toMatchObject({ id: 'line-1', lineNo: 1, pureGold: '37.500' });
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO cast_calculations'))!;
    expect(insert.params.slice(0, 3)).toEqual(['co-1', 'br-1', 'emp-1']);
    expect(insert.params).toContain('not_possible');
    expect(insert.params).toContain('3.333');
    expect(db.calls.filter((c) => c.sql.includes('INSERT INTO cast_calculation_lines'))).toHaveLength(3);
    expect(audit.log).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ entityTable: 'cast_calculations', action: 'create', branchId: 'br-1' }));
    for (const call of db.calls) expect(call.sql).toContain('company_id');
  });

  it('validation reports every field error together and saves nothing', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    const bad = {
      targetWeight: '0', targetPurityMode: 'carat', targetPurity: '25',
      note: 'x'.repeat(501),
      lines: [
        { weight: '10.0001', purityMode: 'points', purity: '97' },
        { weight: '-1', purityMode: 'bogus', purity: '12' },
      ],
    };
    const err: any = await svc.create(user, bad).catch((e) => e);
    expect(Array.isArray(err.getResponse().message)).toBe(true);
    const messages = err.getResponse().message.join(' | ');
    expect(messages).toMatch(/Target weight/);
    expect(messages).toMatch(/Target purity cannot be more than 24/);
    expect(messages).toMatch(/Note cannot be longer/);
    expect(messages).toMatch(/Line 1 weight/);
    expect(messages).toMatch(/Line 1 purity cannot be more than 96/);
    expect(messages).toMatch(/Line 2 weight/);
    expect(messages).toMatch(/Line 2 purity mode/);
    expect(db.calls).toHaveLength(0);

    const noLines: any = await svc.create(user, { ...ownerDto, lines: [] }).catch((e) => e);
    expect(noLines.getResponse().message.join(' | '))
      .toMatch(/at least one available gold line/);
  });

  it('list is branch/company scoped with filtered-set totals', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    const res = await svc.list(user, { search: 'Lot', page: '2', pageSize: '10' });
    expect(res.total).toBe(3);
    expect(res.page).toBe(2);
    expect(res.pageSize).toBe(10);
    expect(res.totals).toEqual({
      count: 3, possible: 2, notPossible: 1,
      targetWeight: '600.000', pureToAdd: '45.000', impurityToAdd: '5.000',
    });
    expect(res.items).toHaveLength(1);
    const totalsCall = db.calls.find((c) => c.sql.includes('COUNT(*)'))!;
    expect(totalsCall.sql).toContain("FILTER (WHERE c.status = 'possible')");
    expect(totalsCall.params.slice(0, 2)).toEqual(['co-1', 'br-1']);
    expect(totalsCall.params).toContain('%Lot%');
    const listCall = db.calls.find((c) => c.sql.includes('LIMIT $6'))!;
    expect(listCall.params.slice(-2)).toEqual([10, 10]);
    expect(listCall.sql).toContain('c.branch_id = $2');
  });

  it('get/update/delete/restore/export stay inside company + branch', async () => {
    const db = fakeDb();
    const { svc, audit } = service(db);
    const record = await svc.get(user, 'calc-1');
    expect(record.id).toBe('calc-1');

    const updated = await svc.update(user, 'calc-1', { ...ownerDto, targetPurity: '20' });
    expect(updated.status).toBe('not_possible'); // read-back row is the canned header
    expect(db.calls.some((c) => c.sql.includes('DELETE FROM cast_calculation_lines'))).toBe(true);
    expect(audit.logDiff).toHaveBeenCalled();

    await expect(svc.delete(user, 'calc-1', '  ')).rejects.toThrow(/Delete reason is required/);
    await expect(svc.delete(user, 'calc-1', 'Entered twice')).resolves.toEqual({ id: 'calc-1', deleted: true });
    await expect(svc.restore(user, 'calc-1')).resolves.toEqual({ id: 'calc-1', restored: true });
    expect(audit.log).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ action: 'delete', reason: 'Entered twice' }));
    expect(audit.log).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ action: 'restore' }));

    const exported = await svc.export(user, { search: 'Waqar' });
    expect(exported.items).toHaveLength(1);
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
    }
  });

  it('a record outside the branch/company reads as not found', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM cast_calculations') ? [] : undefined));
    const { svc } = service(db);
    await expect(svc.get(user, 'foreign-id')).rejects.toThrow('Cast calculation not found');
    const getCall = db.calls.find((c) => c.sql.includes('FROM cast_calculations'))!;
    expect(getCall.sql).toContain('c.company_id = $2 AND c.branch_id = $3');
    expect(getCall.params).toEqual(['foreign-id', 'co-1', 'br-1']);
  });
});

describe('cast calculator migration and seed shape', () => {
  const root = join(__dirname, '..', '..', '..', '..');
  const migration = readFileSync(join(root, 'db/migrations/0082_cast_calculator.sql'), 'utf8');
  const seed = readFileSync(join(root, 'db/seeds/0003_role_templates.sql'), 'utf8');

  it('creates both tenant tables with RLS, soft delete and indexes', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS cast_calculations');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS cast_calculation_lines');
    expect(migration).toContain('numeric(16,3)');
    expect(migration).toContain('deleted_at');
    expect(migration).toContain('delete_reason');
    expect(migration.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(2);
    expect(migration.match(/CREATE POLICY tenant_isolation/g)).toHaveLength(2);
    expect(migration).toContain("current_setting('app.company_id', true)::uuid");
    expect(migration).toContain('REFERENCES companies(id)');
    expect(migration).toContain('REFERENCES branches(id)');
    expect(migration).toContain('REFERENCES employees(id)');
  });

  it('Manager gets all seven rights; Gold Cast holders get view/add/print; revokes untouched', () => {
    for (const action of ['view', 'add', 'edit', 'delete', 'restore', 'print', 'export']) {
      expect(migration).toContain(`'cast_calculator.${action}'`);
      expect(seed).toContain(`'cast_calculator.${action}'`);
    }
    expect(migration).toContain("lower(r.name) = 'manager'");
    expect(migration).toContain("rr.right_key LIKE 'gold_cast.%'");
    expect(migration).toContain("g.right_key LIKE 'gold_cast.%'");
    expect(migration).toContain("lower(r.name) NOT IN ('owner', 'saas admin')");
    expect(migration).not.toMatch(/DELETE FROM employee_rights/);
    expect(migration).not.toMatch(/effect = 'revoke'[^)]*DO UPDATE/);
    expect(migration.match(/ON CONFLICT DO NOTHING/g)!.length).toBeGreaterThanOrEqual(3);
  });
});
