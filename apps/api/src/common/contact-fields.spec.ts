import { contactUpdates, normalizeContactField } from './contact-fields';
import { CompanyAdminService } from '../company-admin/company-admin.service';
import { ModulesService } from '../modules/modules.service';

/** Contact fields (migration 0060): one normaliser for every write path,
 *  branch edit saves them tenant-scoped + audited, profile returns
 *  company/branch contact + generatedBy for export/print headers. */

describe('contact field normaliser', () => {
  it('blank/null clears to NULL, values trim', () => {
    expect(normalizeContactField('address', '  ')).toBeNull();
    expect(normalizeContactField('phone', null)).toBeNull();
    expect(normalizeContactField('address', ' 12 Sarafa Bazaar ')).toBe('12 Sarafa Bazaar');
  });

  it('length caps and formats are enforced', () => {
    expect(() => normalizeContactField('address', 'x'.repeat(501))).toThrow(/at most 500/);
    expect(() => normalizeContactField('phone', 'call-me')).toThrow(/0300-1234567/);
    expect(normalizeContactField('phone', '+92 (300) 123-4567')).toBe('0300-1234567');
    expect(normalizeContactField('phone', '042-3578123')).toBe('042-3578123');
    expect(normalizeContactField('phone', '+92 51 1234567')).toBe('051-1234567');
    expect(() => normalizeContactField('email', 'not-an-email')).toThrow(/valid email/);
    expect(() => normalizeContactField('website', 'nodot')).toThrow(/valid web address/);
    expect(normalizeContactField('website', 'www.example.com')).toBe('www.example.com');
  });

  it('contactUpdates only carries supplied fields', () => {
    expect(contactUpdates({ phone: '+92 300 1234567' }, ['address', 'phone', 'email']))
      .toEqual({ phone: '0300-1234567' });
    expect(contactUpdates({ address: '' }, ['address'])).toEqual({ address: null });
  });
});

const owner: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
  deviceId: null, isPlatform: false, roles: ['Owner'], rights: ['*'],
  modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] | undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const client = {
    query: async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      const rows = handler(flat, params) ?? [];
      return { rows, rowCount: rows.length };
    },
  };
  return {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn(client)),
    withTransaction: jest.fn(async (fn: any) => fn(client)),
    platformQuery: jest.fn(async () => []),
  };
}

describe('branch contact save (Company Admin edit)', () => {
  it('saves address/phone/email tenant-scoped and audits the diff', async () => {
    let branch: any = { id: 'br-1', company_id: 'co-1', name: 'Main', code: 'MB-001', address: null, phone: null, email: null };
    const db = fakeDb((sql, params) => {
      if (sql.startsWith('SELECT * FROM branches')) return [{ ...branch }];
      if (sql.startsWith('UPDATE branches SET')) {
        // sets are address=$2, phone=$3, email=$4 ... company guard last
        branch = { ...branch, address: params[1], phone: params[2], email: params[3] };
        expect(params[params.length - 1]).toBe('co-1');
        expect(sql).toContain('company_id = $');
        return [];
      }
      return [];
    });
    const audit = { log: jest.fn(), logDiff: jest.fn() };
    const svc = new CompanyAdminService(db as any, audit as any, {} as any, {} as any);
    const out: any = await svc.updateBranch(owner, 'br-1', {
      address: ' 12 Sarafa Bazaar ', phone: '0300-1234567', email: 'main@gujrat.example',
    });
    expect(out.changed).toEqual(expect.arrayContaining(['address', 'phone', 'email']));
    expect(branch.address).toBe('12 Sarafa Bazaar');
    expect(audit.logDiff).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ entityTable: 'branches', entityId: 'br-1' }),
      expect.anything(), expect.anything(), expect.arrayContaining(['address', 'phone', 'email']),
    );
  });

  it('blank clears, invalid email saves nothing', async () => {
    const db = fakeDb((sql) => (sql.startsWith('SELECT * FROM branches')
      ? [{ id: 'br-1', company_id: 'co-1', name: 'Main', code: 'MB-001', address: 'Old', phone: null, email: null }]
      : []));
    const svc = new CompanyAdminService(db as any, { logDiff: jest.fn() } as any, {} as any, {} as any);
    await svc.updateBranch(owner, 'br-1', { address: '' });
    const upd = db.calls.find((c) => c.sql.startsWith('UPDATE branches SET'))!;
    expect(upd.params[1]).toBeNull();
    await expect(svc.updateBranch(owner, 'br-1', { email: 'nope' })).rejects.toThrow(/valid email/);
  });
});

describe('company profile contact + generatedBy', () => {
  it('returns company contact, branch contact and the caller as generatedBy', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM companies c')) {
        return [{
          id: 'co-1', name: 'Gujrat Jewellers', logo_attachment_id: null,
          address: 'HQ Road', phone: '053-111', email: 'hq@gujrat.example', website: 'www.gujrat.example',
        }];
      }
      if (sql.includes('FROM branches b')) {
        return [{ id: 'br-1', name: 'Main Branch', code: 'MB-001', address: '12 Sarafa Bazaar', phone: '0300-1', email: null, is_opened: true, plan_name: 'Enterprise' }];
      }
      if (sql.includes('FROM employees WHERE id')) {
        return [{ full_name: 'Waqar', designation: 'Manager' }];
      }
      return [];
    });
    const svc = new ModulesService(db as any, {} as any, {} as any, {} as any);
    const res: any = await svc.myCompanyProfile(owner);
    expect(res.company.address).toBe('HQ Road');
    expect(res.company.website).toBe('www.gujrat.example');
    expect(res.branches[0].address).toBe('12 Sarafa Bazaar');
    expect(res.branches[0].phone).toBe('0300-1');
    // Package name rides the profile for the side-menu identity
    // block (owner, 17 Dec 2026), snapshot name first.
    expect(res.branches[0].plan_name).toBe('Enterprise');
    const branchQuery = db.calls.find((c) => c.sql.includes('FROM branches b'))!;
    expect(branchQuery.sql).toContain("COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name");
    expect(branchQuery.sql).toContain('bs.deleted_at IS NULL');
    expect(branchQuery.params).toEqual(['co-1']);
    expect(res.generatedBy).toEqual({ name: 'Waqar', designation: 'Manager' });
    // generatedBy lookup is tenant-scoped to the caller's company.
    const me = db.calls.find((c) => c.sql.includes('FROM employees WHERE id'))!;
    expect(me.sql).toContain('company_id = $2');
    expect(me.params).toEqual(['emp-1', 'co-1']);
  });
});
