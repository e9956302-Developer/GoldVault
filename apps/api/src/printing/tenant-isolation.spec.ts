import { PrintingService } from './printing.service';

/**
 * Tenant-isolation sweep (Lane C3): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so printing gates explicitly. Templates visible
 * to a company are its own plus the platform defaults (company_id NULL —
 * the one intentional shared read); mutations touch own templates only, a
 * template branch must belong to the caller's company, and voucher/payslip
 * data is gated on the caller's company (foreign document = not found).
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: ['reports', 'gold_cast', 'gold_cash', 'workshop', 'ready_made_sales', 'hr_payroll'], pages: [], totpPending: false,
};

type Handler = (sql: string, params: any[]) => any[] | undefined;

function fakeDb(handler: Handler = () => undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  return {
    calls,
    // planFlagEnabled: no subscription snapshot = grandfathered (allowed).
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({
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
const updates = (db: any) => db.calls.filter((c: any) => c.sql.startsWith('UPDATE print_templates'));

describe('printing tenant isolation', () => {
  it('listTemplates returns own templates plus platform defaults only', async () => {
    const db = fakeDb(() => []);
    await svc(db).listTemplates(user, 'gold_cast', false, 'br-1');
    expect(db.calls[0].sql).toContain('(t.company_id = $4 OR t.company_id IS NULL)');
    expect(db.calls[0].sql).toContain('b.company_id = t.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it.each([
    ['deleteTemplate', (s: any) => s.deleteTemplate(user, 'foreign-t', 'reason')],
    ['restoreTemplate', (s: any) => s.restoreTemplate(user, 'foreign-t')],
    ['restoreSampleTemplate', (s: any) => s.restoreSampleTemplate(user, 'foreign-t')],
    ['saveTemplate (edit)', (s: any) => s.saveTemplate(user, { id: 'foreign-t', docType: 'gold_cast', name: 'x', htmlBody: 'y' })],
  ])('%s on another company\'s template is not found and writes nothing', async (_name, run) => {
    const db = fakeDb(() => []); // company gate returns no row for a foreign id
    await expect(run(svc(db))).rejects.toThrow(/not found/i);
    expect(db.calls[0].sql).toContain('(company_id = $2 OR company_id IS NULL)');
    expect(db.calls[0].params).toContain('co-1');
    expect(updates(db)).toHaveLength(0);
  });

  it('platform default template still cannot be deleted/edited by a company user', async () => {
    const db = fakeDb((sql) => (sql.startsWith('SELECT') ? [{ company_id: null }] : undefined));
    await expect(svc(db).deleteTemplate(user, 'platform-t', 'reason'))
      .rejects.toThrow('platform default cannot be deleted');
    await expect(svc(db).saveTemplate(user, { id: 'platform-t', docType: 'gold_cast', name: 'x', htmlBody: 'y' }))
      .rejects.toThrow('platform default cannot be edited');
    expect(updates(db)).toHaveLength(0);
  });

  it('own template delete/update carry the company gate in the UPDATE itself', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT company_id')) return [{ company_id: 'co-1' }];
      if (sql.includes('FROM branches')) return [{ id: 'br-1' }];
      return undefined;
    });
    await svc(db).deleteTemplate(user, 't-1', 'reason');
    await svc(db).saveTemplate(user, { id: 't-1', docType: 'gold_cast', name: 'x', htmlBody: 'y', branchId: 'br-1' });
    expect(updates(db)).toHaveLength(2);
    for (const u of updates(db)) {
      expect(u.sql).toContain('company_id = $');
      expect(u.params).toContain('co-1');
    }
  });

  it('a template branch from another company is refused (FK ownership)', async () => {
    const db = fakeDb(() => []); // branch lookup is company-gated: foreign branch = no row
    await expect(svc(db).saveTemplate(user, { docType: 'gold_cast', name: 'x', htmlBody: 'y', branchId: 'foreign-br' }))
      .rejects.toThrow('Branch not found in your company');
    const branch = db.calls.find((c) => c.sql.includes('FROM branches'))!;
    expect(branch.sql).toContain('company_id = $2');
    expect(branch.params).toEqual(['foreign-br', 'co-1']);
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO print_templates'))).toBe(false);
  });

  it('new template is created in the caller company', async () => {
    const db = fakeDb((sql) => (sql.startsWith('INSERT INTO print_templates') ? [{ id: 't-new' }] : undefined));
    await svc(db).saveTemplate(user, { docType: 'gold_cast', name: 'x', htmlBody: 'y' });
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO print_templates'))!;
    expect(insert.params[0]).toBe('co-1');
  });

  it('voucher for another company\'s document is not found', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM companies')
      ? [{ name: 'Mine', code: 'M', tagline: null, receipt_footer: null, software_name: null }] : []));
    await expect(svc(db).renderVoucher(user, 'gold_cast', 'foreign-doc'))
      .rejects.toThrow('Document not found');
    const head = db.calls.find((c) => c.sql.includes('FROM gold_cast_documents'))!;
    expect(head.sql).toContain('d.company_id = $2');
    expect(head.sql).toContain('p.company_id = $2');
    expect(head.sql).toContain('b.company_id = $2');
    expect(head.params).toEqual(['foreign-doc', 'co-1']);
  });

  it('payslip for another company\'s payroll line is not found', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM companies')
      ? [{ name: 'Mine', code: 'M', tagline: null, receipt_footer: null, software_name: null }] : []));
    await expect(svc(db).renderVoucher(user, 'payslip', 'foreign-line'))
      .rejects.toThrow('Payslip line not found');
    const slip = db.calls.find((c) => c.sql.includes('FROM payroll_lines'))!;
    expect(slip.sql).toContain('d.company_id = $2');
    expect(slip.sql).toContain('e.company_id = $2');
    expect(slip.params).toEqual(['foreign-line', 'co-1']);
  });

  it('own gold_cast voucher: lines, product names and balance strip are company-gated', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM companies')) return [{ name: 'Mine', code: 'M', tagline: null, receipt_footer: null, software_name: null }];
      if (sql.includes('FROM gold_cast_documents')) return [{
        id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', party_id: 'party-1',
        company_doc_no: 'GC-1', branch_serial_no: 'B-1', doc_date: '2026-12-14',
        receive_gold: '10', converted_gold: '0', posted_gold_delta: '1',
      }];
      if (sql.includes('FROM gold_cast_lines')) return [{ id: 'l-1', product_name: 'Ring', cast_weight: '1', waste: '0', tot_weight: '1', net_weight: '1' }];
      if (sql.includes('FROM party_balances')) return [{ gold_balance: '5' }];
      if (sql.includes('FROM print_templates')) return [{ id: 't-1', html_body: '{{company_name}} {{doc_no}}', css: '', paper_size: 'A4' }];
      return undefined;
    });
    const out = await svc(db).renderVoucher(user, 'gold_cast', 'doc-1');
    expect(out.html).toContain('Mine');
    const lines = db.calls.find((c) => c.sql.includes('FROM gold_cast_lines'))!;
    expect(lines.sql).toContain('pr.company_id = $2');
    expect(lines.params).toEqual(['doc-1', 'co-1']);
    const balance = db.calls.find((c) => c.sql.includes('FROM party_balances'))!;
    expect(balance.sql).toContain('company_id = $2');
    expect(balance.params).toEqual(['party-1', 'co-1']);
    const template = db.calls.find((c) => c.sql.includes('FROM print_templates'))!;
    expect(template.sql).toContain('company_id = $1'); // own branch template first
    expect(template.params).toContain('co-1');
  });

  it('workshop_return voucher gates head and parent job, sale lines gate stock item + product', async () => {
    const company = [{ name: 'Mine', code: 'M', tagline: null, receipt_footer: null, software_name: null }];
    const db = fakeDb((sql) => {
      if (sql.includes('FROM companies')) return company;
      if (sql.includes('FROM workshop_returns')) return [{ id: 'wr-1', branch_id: 'br-1', return_date: '2026-12-14' }];
      if (sql.includes('FROM workshop_return_lines')) return [];
      if (sql.includes('FROM print_templates')) return [{ id: 't-1', html_body: 'x', css: '', paper_size: 'A4' }];
      return undefined;
    });
    await svc(db).renderVoucher(user, 'workshop_return', 'wr-1');
    const head = db.calls.find((c) => c.sql.includes('FROM workshop_returns'))!;
    expect(head.sql).toContain('d.company_id = $2');
    expect(head.sql).toContain('j.company_id = $2');
    expect(head.sql).not.toContain('d.party_id'); // workshop_returns has no party_id

    const db2 = fakeDb((sql) => {
      if (sql.includes('FROM companies')) return company;
      if (sql.includes('FROM sales_documents')) return [{ id: 's-1', branch_id: 'br-1', party_id: null }];
      if (sql.includes('FROM sales_lines')) return [];
      if (sql.includes('FROM print_templates')) return [{ id: 't-1', html_body: 'x', css: '', paper_size: 'A4' }];
      return undefined;
    });
    await svc(db2).renderVoucher(user, 'ready_made_sale', 's-1');
    const lines = db2.calls.find((c) => c.sql.includes('FROM sales_lines'))!;
    expect(lines.sql).toContain('si.company_id = $2');
    expect(lines.sql).toContain('pr.company_id = $2');
    expect(lines.sql).not.toContain('l.product_id'); // sales_lines has no product_id
  });
});
