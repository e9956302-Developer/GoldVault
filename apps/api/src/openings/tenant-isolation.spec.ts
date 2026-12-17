import { OpeningsService } from './openings.service';

/**
 * Tenant isolation (Lane B4): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so RLS alone scopes nothing. These tests pin
 * the explicit company_id filter on OB/OS lists (branch filter optional
 * — omitted, the list defaults to the caller's company), the by-id
 * gates on documents and their lines, and branch/party/product FK
 * ownership. The fake DB returns no rows for a company-scoped lookup
 * of a foreign id — exactly what Postgres does once the filter exists.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

type Handler = (sql: string, params: any[]) => any[] | undefined;

function fakeDb(handler: Handler = () => undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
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
    applyPartyDelta: jest.fn(async () => undefined),
    applyStockDelta: jest.fn(async () => undefined),
  };
  const svc = new OpeningsService(
    db as any,
    { log: jest.fn(async () => undefined) } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'OB-2026-000001', branchSerialNo: 'OB-01-2026-000001' })) } as any,
    posting as any,
  );
  return { svc, posting };
}

const ownBranch: Handler = (sql) =>
  sql.includes('FROM branches WHERE id') ? [{ id: 'br-1', code: '01', is_opened: false }] : undefined;

/** assertOwned lookups succeed for the ids asked about. */
const owned: Handler = (sql, params) =>
  /FROM (parties|products) WHERE company_id/.test(sql)
    ? (params[1] as string[]).map((id) => ({ id }))
    : ownBranch(sql, params);

describe('opening lists default to the caller company', () => {
  it('listBalanceDocs/listStockDocs scope by company with or without a branch', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    await svc.listBalanceDocs(user); // no branch filter
    await svc.listStockDocs(user, { branchId: 'foreign-branch' });
    expect(db.calls[0].sql).toContain('d.company_id = $4');
    expect(db.calls[0].params).toEqual([null, null, false, 'co-1']);
    expect(db.calls[1].sql).toContain('d.company_id = $4');
    expect(db.calls[1].params).toEqual(['foreign-branch', null, false, 'co-1']);
  });
});

describe('opening by-id gates hide other companies\' documents', () => {
  it('get/post/update/delete/restore answer NotFound for OB and OS', async () => {
    const db = fakeDb(); // scoped lookup finds nothing for a foreign id
    const { svc } = service(db);
    await expect(svc.getBalanceDoc(user, 'foreign-doc')).rejects.toThrow('Opening document not found');
    await expect(svc.getStockDoc(user, 'foreign-doc')).rejects.toThrow('Opening document not found');
    await expect(svc.postBalanceDoc(user, 'foreign-doc')).rejects.toThrow('Opening document not found');
    await expect(svc.postStockDoc(user, 'foreign-doc')).rejects.toThrow('Opening document not found');
    await expect(svc.updateBalanceDoc(user, 'foreign-doc', {
      asOfDate: '2026-12-01', lines: [{ partyId: 'party-1', gold: '1', amount: '0' }],
    })).rejects.toThrow('Opening document not found');
    await expect(svc.updateStockDoc(user, 'foreign-doc', {
      asOfDate: '2026-12-01', lines: [{ productId: 'prod-1', qty: '1', weight: '1' }],
    })).rejects.toThrow('Opening document not found');
    await expect(svc.deleteBalanceDoc(user, 'foreign-doc', 'reason')).rejects.toThrow('Opening document not found');
    await expect(svc.deleteStockDoc(user, 'foreign-doc', 'reason')).rejects.toThrow('Opening document not found');
    await expect(svc.restoreBalanceDoc(user, 'foreign-doc')).rejects.toThrow('Deleted opening document not found');
    await expect(svc.restoreStockDoc(user, 'foreign-doc')).rejects.toThrow('Deleted opening document not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    expect(db.calls.some((c) => /^(UPDATE|DELETE|INSERT)/.test(c.sql))).toBe(false);
  });
});

describe('opening FK ownership on create', () => {
  it('refuses a foreign branch and foreign party/product lines', async () => {
    // Foreign branch: scoped branch lookup finds nothing.
    let db = fakeDb(() => []);
    await expect(service(db).svc.createBalanceDoc(user, {
      branchId: 'foreign-branch', asOfDate: '2026-12-01',
      lines: [{ partyId: 'party-1', gold: '1', amount: '0' }],
    })).rejects.toThrow('Branch not found');
    expect(db.calls[0].sql).toContain('company_id = $2');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO opening_balance_documents'))).toBe(false);

    // Own branch, foreign party.
    db = fakeDb((sql, params) => (sql.includes('FROM parties') ? [] : owned(sql, params)));
    await expect(service(db).svc.createBalanceDoc(user, {
      branchId: 'br-1', asOfDate: '2026-12-01',
      lines: [{ partyId: 'foreign-party', gold: '1', amount: '0' }],
    })).rejects.toThrow('Party does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO opening_balance_documents'))).toBe(false);

    // Own branch, foreign product.
    db = fakeDb((sql, params) => (sql.includes('FROM products') ? [] : owned(sql, params)));
    await expect(service(db).svc.createStockDoc(user, {
      branchId: 'br-1', asOfDate: '2026-12-01',
      lines: [{ productId: 'foreign-prod', qty: '1', weight: '1' }],
    })).rejects.toThrow('Product does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO opening_stock_documents'))).toBe(false);
  });

  it('recordPartyOpening refuses a foreign party before inserting', async () => {
    const db = fakeDb((sql, params) => (sql.includes('FROM parties') ? [] : owned(sql, params)));
    await expect(service(db).svc.recordPartyOpening(db.client as any, user, {
      branchId: 'br-1', partyId: 'foreign-party', gold: '1', amount: '0', asOfDate: '2026-12-01',
    })).rejects.toThrow('Party does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO opening_balance_documents'))).toBe(false);
  });

  it('creates with own branch/party, stamping the caller company', async () => {
    const db = fakeDb((sql, params) =>
      sql.includes('INSERT INTO opening_balance_documents') ? [{ id: 'doc-1' }] : owned(sql, params));
    const res = await service(db).svc.createBalanceDoc(user, {
      branchId: 'br-1', asOfDate: '2026-12-01',
      lines: [{ partyId: 'party-1', gold: '1', amount: '0' }],
    });
    expect(res.id).toBe('doc-1');
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO opening_balance_documents'))!;
    expect(insert.params[0]).toBe('co-1');
  });
});

describe('opening stored lines are re-checked at post', () => {
  it('postBalanceDoc refuses a draft whose line names a foreign party', async () => {
    const db = fakeDb((sql, params) => {
      if (sql.includes('FROM opening_balance_documents WHERE id')) {
        return [{ id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft', as_of_date: '2026-12-01' }];
      }
      if (sql.includes('COUNT(*)')) return [{ n: 1 }];
      if (sql.includes('FROM opening_balance_lines')) return [{ party_id: 'foreign-party', gold: '1', amount: '0' }];
      if (sql.includes('FROM parties')) return [];
      return owned(sql, params);
    });
    const { svc, posting } = service(db);
    await expect(svc.postBalanceDoc(user, 'doc-1')).rejects.toThrow('Party does not belong to this company');
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE opening_balance_documents'))).toBe(false);
  });

  it('postStockDoc refuses a draft whose line names a foreign product', async () => {
    const db = fakeDb((sql, params) => {
      if (sql.includes('FROM opening_stock_documents WHERE id')) {
        return [{ id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft', as_of_date: '2026-12-01' }];
      }
      if (sql.includes('COUNT(*)')) return [{ n: 1 }];
      if (sql.includes('FROM opening_stock_lines')) return [{ product_id: 'foreign-prod', qty: '1', weight: '1' }];
      if (sql.includes('FROM products')) return [];
      return owned(sql, params);
    });
    const { svc, posting } = service(db);
    await expect(svc.postStockDoc(user, 'doc-1')).rejects.toThrow('Product does not belong to this company');
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE opening_stock_documents'))).toBe(false);
  });
});
