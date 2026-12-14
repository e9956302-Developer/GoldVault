import { PartiesService } from './parties.service';

/**
 * Tenant isolation (Lane C1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants (see company-admin/staff-company-scope.spec.ts). These tests pin
 * the company predicate on every parties read/write, including by-id gates
 * and the opening-balance branch FK.
 */

const owner: any = {
  employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new PartiesService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { recordPartyOpening: jest.fn() } as any,
  );
}

describe('parties tenant isolation', () => {
  it('list is company-scoped, balances joined within the same company', async () => {
    const db = fakeDb();
    await service(db).list(owner);
    expect(db.calls[0].sql).toContain('p.company_id = $5');
    expect(db.calls[0].sql).toContain('b.company_id = p.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('summary aggregates only the caller company', async () => {
    const db = fakeDb(() => [{ total: 0 }]);
    await service(db).summary(owner);
    expect(db.calls[0].sql).toContain('WHERE p.company_id = $1');
    expect(db.calls[0].sql).toContain('b.company_id = p.company_id');
    expect(db.calls[0].params).toEqual(['co-1']);
  });

  it('by-id mutations are company-gated (foreign party = not found)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.update(owner, 'foreign-party', { name: 'X' })).rejects.toThrow('Party not found');
    await expect(svc.softDelete(owner, 'foreign-party', 'reason')).rejects.toThrow('Party not found');
    await expect(svc.restore(owner, 'foreign-party')).rejects.toThrow('Deleted party not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
  });

  it('history is company-scoped', async () => {
    const db = fakeDb();
    await service(db).history(owner, 'foreign-party');
    expect(db.calls[0].sql).toContain('a.company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-party', 'co-1']);
  });

  it('create stamps the caller company on party and balance rows', async () => {
    const db = fakeDb((sql) => (sql.includes('INSERT INTO parties') ? [{ id: 'p1' }] : []));
    await service(db).create(owner, { name: 'Ali', is_customer: true });
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO parties'))!;
    expect(insert.params[0]).toBe('co-1');
    const balance = db.calls.find((c) => c.sql.includes('INSERT INTO party_balances'))!;
    expect(balance.params).toEqual(['p1', 'co-1']);
  });

  it('opening balance refuses a branch outside the caller company', async () => {
    const db = fakeDb(); // branch lookup finds nothing in co-1
    await expect(
      service(db).create(owner, { name: 'Ali', opening: { gold: '5', direction: 'party_owes' } }),
    ).rejects.toThrow('Branch not found');
    expect(db.calls[0].sql).toContain('FROM branches WHERE id = $1 AND company_id = $2');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO parties'))).toBe(false);
  });
});
