import { WorkshopService } from './workshop.service';

/**
 * Tenant isolation (Lane B4): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so RLS alone scopes nothing. These tests pin
 * the explicit company_id filter on workshop lists/summaries (incl.
 * karigar_balances, which previously had no WHERE at all), the by-id
 * gates, and branch/karigar/product FK ownership. The fake DB returns
 * no rows for a company-scoped lookup of a foreign id — exactly what
 * Postgres does once the filter is present.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

type Handler = (sql: string, params: any[]) => any[] | undefined;

function fakeDb(handler: Handler = () => undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    return { rows: handler(flat, params) ?? [], rowCount: 0 };
  };
  return {
    calls,
    client: { query: run },
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  const posting = {
    applyStockDelta: jest.fn(async () => undefined),
    applyKarigarDelta: jest.fn(async () => undefined),
    applyPartyDelta: jest.fn(async () => undefined),
  };
  const svc = new WorkshopService(
    db as any,
    { log: jest.fn(async () => undefined) } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'WJ-2026-000001', branchSerialNo: 'WJ-01-2026-000001' })) } as any,
    posting as any,
    { notify: jest.fn(async () => []), emit: jest.fn(async () => undefined) } as any,
  );
  return { svc, posting };
}

/** assertOwned lookups succeed for the ids asked about. */
const owned: Handler = (sql, params) =>
  /FROM (branches|employees|parties|products) WHERE company_id/.test(sql)
    ? (params[1] as string[]).map((id) => ({ id }))
    : undefined;

const jobDto = {
  branchId: 'br-1', karigarEmployeeId: 'kar-1', docDate: '2026-12-01',
  lines: [{ productId: 'prod-1', weight: '10', qty: '1' }],
};

describe('workshop lists and summaries are company-scoped', () => {
  it('list, karigarBalances, lossEntries and pendingCharges all filter by company', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    await svc.list(user);
    await svc.karigarBalances(user);
    await svc.lossEntries(user); // branch optional — still own company only
    await svc.pendingCharges(user);
    expect(db.calls[0].sql).toContain('d.company_id = $3');
    expect(db.calls[0].sql).toContain('r.company_id = d.company_id');
    expect(db.calls[1].sql).toContain('WHERE b.company_id = $1');
    expect(db.calls[1].params).toEqual(['co-1']);
    expect(db.calls[2].sql).toContain('l.company_id = $2');
    expect(db.calls[2].params).toEqual([null, 'co-1']);
    expect(db.calls[3].sql).toContain('c.company_id = $1');
    for (const call of db.calls) expect(call.params).toContain('co-1');
  });
});

describe('workshop by-id gates hide other companies\' jobs', () => {
  it('get/post/return/close/update/delete/restore answer NotFound', async () => {
    const db = fakeDb(); // scoped lookup finds nothing for a foreign id
    const { svc } = service(db);
    await expect(svc.get(user, 'foreign-job')).rejects.toThrow('Document not found');
    await expect(svc.post(user, 'foreign-job')).rejects.toThrow('Document not found');
    await expect(svc.addReturn(user, 'foreign-job', {
      returnDate: '2026-12-02', lines: [{ productId: 'prod-1', weight: '1' }],
    })).rejects.toThrow('Job not found');
    await expect(svc.close(user, 'foreign-job', {})).rejects.toThrow('Job not found');
    await expect(svc.update(user, 'foreign-job', {
      karigarEmployeeId: 'kar-1', docDate: '2026-12-01',
      lines: [{ productId: 'prod-1', weight: '10' }],
    })).rejects.toThrow('Document not found');
    await expect(svc.delete(user, 'foreign-job', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(user, 'foreign-job')).rejects.toThrow('Deleted document not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    expect(db.calls.some((c) => /^(UPDATE|DELETE|INSERT)/.test(c.sql))).toBe(false);
  });
});

describe('workshop FK ownership on create', () => {
  it('refuses a foreign branch, karigar party and product before inserting', async () => {
    // Foreign branch: scoped branches lookup finds nothing.
    let db = fakeDb(() => []);
    await expect(service(db).svc.create(user, jobDto))
      .rejects.toThrow('Branch does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO workshop_documents'))).toBe(false);

    // Own branch, foreign karigar party.
    db = fakeDb((sql, params) => (sql.includes('FROM parties') ? [] : owned(sql, params)));
    await expect(service(db).svc.create(user, { ...jobDto, karigarEmployeeId: undefined, karigarPartyId: 'foreign-party' }))
      .rejects.toThrow('Karigar does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO workshop_documents'))).toBe(false);

    // Own branch + karigar, foreign product.
    db = fakeDb((sql, params) => (sql.includes('FROM products') ? [] : owned(sql, params)));
    await expect(service(db).svc.create(user, jobDto))
      .rejects.toThrow('Product does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO workshop_documents'))).toBe(false);
  });

  it('creates with own branch/karigar/product, stamping the caller company', async () => {
    const db = fakeDb((sql, params) =>
      sql.includes('INSERT INTO workshop_documents') ? [{ id: 'job-1' }] : owned(sql, params));
    const res = await service(db).svc.create(user, jobDto);
    expect(res.id).toBe('job-1');
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO workshop_documents'))!;
    expect(insert.params[0]).toBe('co-1');
  });
});

describe('workshop stored lines are re-checked before stock/balance moves', () => {
  const ownDraft = {
    id: 'job-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft',
    karigar_employee_id: 'kar-1', karigar_party_id: null,
    doc_date: '2026-12-01', total_issued: '10.000',
  };

  it('post refuses a draft whose issue line names a foreign product', async () => {
    const db = fakeDb((sql, params) => {
      if (sql.includes('FROM workshop_documents WHERE id')) return [ownDraft];
      if (sql.includes('FROM workshop_issue_lines')) {
        return [{ product_id: 'foreign-prod', qty: '1', weight: '10', source: 'stock' }];
      }
      if (sql.includes('FROM products')) return [];
      return owned(sql, params);
    });
    const { svc, posting } = service(db);
    await expect(svc.post(user, 'job-1')).rejects.toThrow('Product does not belong to this company');
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(posting.applyKarigarDelta).not.toHaveBeenCalled();
  });

  it('addReturn refuses a foreign return-line product', async () => {
    const db = fakeDb((sql, params) => {
      if (sql.includes('FROM workshop_documents WHERE id')) return [{ ...ownDraft, status: 'open' }];
      if (sql.includes('FROM products')) return [];
      return owned(sql, params);
    });
    const { svc, posting } = service(db);
    await expect(svc.addReturn(user, 'job-1', {
      returnDate: '2026-12-02', lines: [{ productId: 'foreign-prod', weight: '1' }],
    })).rejects.toThrow('Product does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO workshop_returns'))).toBe(false);
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
  });
});
