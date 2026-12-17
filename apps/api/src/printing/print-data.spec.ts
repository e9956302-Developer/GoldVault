import { PrintingService, PRINT_DOC_TYPES } from './printing.service';

/** Print-data backend: saved record + resolved template (branch copy first,
 *  company fallback, platform default), rights/package gate = page view,
 *  tenant-scoped heads, all transaction families covered. */

const base: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
  deviceId: null, isPlatform: false, roles: ['Manager'], rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'],
  modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] | undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_c: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push({ sql: flat, params });
        const rows = handler(flat, params) ?? [];
        return { rows, rowCount: rows.length };
      },
    })),
  };
}
const svc = (db: any) => new PrintingService(db as any, { log: jest.fn() } as any);

const company = [{ name: 'Gujrat Jewellers', code: 'GJ', tagline: null, receipt_footer: null, software_name: null }];
const tpl = (scope: string) => [{ id: `tpl-${scope}`, name: scope, doc_type: 'gold_cast', paper_size: 'A5', html_body: '<p>{{doc_no}}</p>', css: '', company_id: scope === 'platform' ? null : 'co-1', branch_id: scope === 'branch' ? 'br-1' : null }];

function goldCastDb(branchTpl: boolean, companyTpl: boolean) {
  return fakeDb((sql) => {
    if (sql.includes('FROM companies')) return company;
    if (sql.includes('FROM gold_cast_documents')) return [{ id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', party_id: 'p-1', company_doc_no: 'GC-2026-1', branch_serial_no: 'GC-MB-2026-1', doc_date: '2026-12-14', receive_gold: '10.000', converted_gold: '0', posted_gold_delta: '9.500', party_name: 'Ali', branch_name: 'Main' }];
    if (sql.includes('FROM gold_cast_lines')) return [{ id: 'l1', cast_weight: '10.000', waste: '0.5000', tot_weight: '10.5000', net_weight: '9.5000' }];
    if (sql.includes('FROM party_balances')) return [{ gold_balance: '19.500' }];
    if (sql.includes('FROM print_templates') && sql.includes('branch_id = $2')) return branchTpl ? tpl('branch') : [];
    if (sql.includes('FROM print_templates') && sql.includes('branch_id IS NULL')) return companyTpl ? tpl('company') : [];
    if (sql.includes('FROM print_templates')) return tpl('platform');
    return [];
  });
}

describe('print data', () => {
  it('covers every transaction family', () => {
    expect(PRINT_DOC_TYPES).toEqual(expect.arrayContaining([
      'gold_cast', 'gold_cast_jewellery', 'jewellery_order', 'jewellery_receive',
      'old_gold_purchase', 'gold_cash', 'ready_made_sale', 'expense', 'gold_expense',
      'gold_conversion', 'stock_conversion', 'inter_branch_transfer', 'counter_transfer',
      'melting', 'repair_job', 'workshop_job', 'workshop_return', 'payslip',
    ]));
  });

  it('branch template wins; record figures exactly as saved', async () => {
    const out: any = await svc(goldCastDb(true, true)).printData(base, 'gold_cast', 'doc-1');
    expect(out.template.scope).toBe('branch');
    expect(out.record.company_doc_no).toBe('GC-2026-1');
    expect(out.record.total_net_weight).toBe('9.5000');
    expect(out.record.prev_gold_balance).toBe('10.000');
    expect(out.html).toContain('GC-2026-1');
  });

  it('company fallback, then platform default', async () => {
    expect((await svc(goldCastDb(false, true)).printData(base, 'gold_cast', 'doc-1') as any).template.scope).toBe('company');
    expect((await svc(goldCastDb(false, false)).printData(base, 'gold_cast', 'doc-1') as any).template.scope).toBe('platform');
  });

  it('rights gate = page view; package gate applies even to Owner', async () => {
    const noRight = { ...base, rights: ['expenses.create'] };
    await expect(svc(goldCastDb(true, true)).printData(noRight, 'gold_cast', 'doc-1')).rejects.toThrow(/Missing right/);
    const noModule = { ...base, modules: ['expenses'] };
    await expect(svc(goldCastDb(true, true)).printData(noModule, 'gold_cast', 'doc-1')).rejects.toThrow(/not in your company's package/);
  });

  it('foreign document is not found (company gate on head)', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM companies') ? company : []));
    await expect(svc(db).printData(base, 'expense', 'foreign')).rejects.toThrow(/not found/i);
    const head = db.calls.find((c) => c.sql.includes('expense_documents'));
    expect(head!.sql).toContain('d.company_id = $2');
    expect(head!.sql).toContain('et.company_id = $2');
  });

  it('stock conversion carries OUT lines and IN lines; transfer branch = from-branch', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM companies')) return company;
      if (sql.includes('FROM stock_conversion_documents')) return [{ id: 'sc1', branch_id: 'br-1', company_doc_no: 'SC-1', target_product_name: 'Bangle' }];
      if (sql.includes('FROM stock_conversion_in_lines')) return [{ id: 'i1', product_name: 'Bangle', qty: '2', weight: '20.000' }];
      if (sql.includes('FROM stock_conversion_lines')) return [{ id: 'o1', product_name: 'Ring', qty: '4', weight: '20.000' }];
      if (sql.includes('FROM print_templates')) return [{ ...tpl('platform')[0], doc_type: 'stock_conversion' }];
      return [];
    });
    const out: any = await svc(db).printData(base, 'stock_conversion', 'sc1');
    expect(out.record.lines[0].product_name).toBe('Ring');
    expect(out.record.in_lines[0].product_name).toBe('Bangle');

    const db2 = fakeDb((sql) => {
      if (sql.includes('FROM companies')) return company;
      if (sql.includes('FROM transfer_documents')) return [{ id: 't1', branch_id: 'br-1', from_branch_id: 'br-1', to_branch_id: 'br-2', from_branch_name: 'Main', to_branch_name: 'City', company_doc_no: 'TR-1' }];
      if (sql.includes('FROM transfer_lines')) return [];
      if (sql.includes('FROM print_templates')) return [{ ...tpl('platform')[0], doc_type: 'inter_branch_transfer' }];
      return [];
    });
    const out2: any = await svc(db2).printData(base, 'inter_branch_transfer', 't1');
    expect(out2.record.to_branch_name).toBe('City');
    expect(db2.calls.find((c) => c.sql.includes('transfer_documents'))!.sql).toContain('d.from_branch_id AS branch_id');
  });

  it('getTemplate is own-or-platform only', async () => {
    const db = fakeDb(() => []);
    await expect(svc(db).getTemplate(base, 'foreign-t')).rejects.toThrow(/not found/i);
    expect(db.calls[0].sql).toContain('(t.company_id = $2 OR t.company_id IS NULL)');
  });

  it('unknown doc type refused before any query', async () => {
    const db = fakeDb(() => []);
    await expect(svc(db).printData(base, 'nope', 'x')).rejects.toThrow(/Unknown voucher type/);
    expect(db.calls).toHaveLength(0);
  });
});
