import { AttachmentsService } from './attachments.service';

/**
 * Tenant isolation (Lane C2): RLS is ENABLEd, not FORCEd, and the API
 * connects as table owner, so only explicit company_id predicates isolate.
 * Attachments are polymorphic, so attach/list also verify the target
 * entity belongs to the caller company (allowlisted tables only);
 * download/delete/restore are gated by id to the caller company. The one
 * cross-company surface is platform (SaaS Admin) review of subscription
 * payment/invoice proofs.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};
const platform: any = { ...user, companyId: 'platform-co', isPlatform: true, roles: ['SaaS Admin'] };

function fakeDb(respond: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = respond(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  const storage = {
    put: jest.fn(async () => ({ storageKey: 'co-1/file.png', sizeBytes: 3 })),
    get: jest.fn(async () => Buffer.from('img')),
  };
  const svc = new AttachmentsService(db as any, { log: jest.fn() } as any, storage as any);
  return { svc, storage };
}

const file = { originalname: 'photo.png', mimetype: 'image/png', size: 3, buffer: Buffer.from('img') };

describe('attachments tenant isolation', () => {
  it('download by id is gated to the caller company', async () => {
    const db = fakeDb(); // foreign attachment: nothing inside co-1
    const { svc, storage } = service(db);
    await expect(svc.download(user, 'foreign')).rejects.toThrow('Attachment not found');
    expect(db.calls[0].sql).toContain('company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign', 'co-1', false]);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('upload verifies entity ownership before storing anything', async () => {
    const db = fakeDb(); // product belongs to another company
    const { svc, storage } = service(db);
    await expect(svc.upload(user, { entityTable: 'products', entityId: 'foreign' }, file))
      .rejects.toThrow('Attachment target not found');
    expect(db.calls[0].sql).toContain('FROM products');
    expect(db.calls[0].sql).toContain('company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign', 'co-1', false]);
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('upload rejects unknown entity tables instead of interpolating them', async () => {
    const db = fakeDb();
    const { svc, storage } = service(db);
    await expect(svc.upload(user, { entityTable: 'employees; DROP TABLE employees', entityId: 'x' }, file))
      .rejects.toThrow('Unsupported attachment target');
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('upload to an own entity stores under the caller company', async () => {
    const db = fakeDb((sql) => [{ id: sql.startsWith('INSERT') ? 'att-1' : 'prod-1' }]);
    const { svc, storage } = service(db);
    const res = await svc.upload(user, { entityTable: 'products', entityId: 'prod-1' }, file);
    expect(res.id).toBe('att-1');
    expect(storage.put).toHaveBeenCalledWith('co-1', 'photo.png', file.buffer);
  });

  it('line-table targets resolve ownership through the parent document', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    await expect(svc.list(user, 'old_gold_purchase_lines', 'foreign-line'))
      .rejects.toThrow('Attachment target not found');
    expect(db.calls[0].sql).toContain('JOIN old_gold_purchase_documents d');
    expect(db.calls[0].sql).toContain('d.company_id = $2');
  });

  it('list verifies the entity and scopes attachment rows to the company', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM attachments') ? [{ id: 'att-1' }] : [{ id: 'party-1' }]));
    const { svc } = service(db);
    const rows = await svc.list(user, 'parties', 'party-1');
    expect(rows).toHaveLength(1);
    const list = db.calls.find((c) => c.sql.includes('FROM attachments'))!;
    expect(list.sql).toContain('company_id = $3');
    expect(list.params).toEqual(['parties', 'party-1', 'co-1', false]);
  });

  it('delete and restore are company-scoped by id', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    await expect(svc.remove(user, 'foreign', 'reason')).rejects.toThrow('Attachment not found');
    await expect(svc.restore(user, 'foreign')).rejects.toThrow('Deleted attachment not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
      expect(call.params).toContain(false); // tenant: no platform relaxation
    }
  });

  it('platform users may reach subscription payment proofs only', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM attachments')
      ? [{ storage_key: 'co-9/proof.png', file_name: 'proof.png', mime_type: 'image/png', entity_table: 'subscription_payments' }]
      : []));
    const { svc, storage } = service(db);
    const res = await svc.download(platform, 'att-9');
    expect(res.fileName).toBe('proof.png');
    expect(db.calls[0].sql).toContain("entity_table IN ('subscription_payments', 'subscription_invoices')");
    expect(db.calls[0].params).toEqual(['att-9', 'platform-co', true]);
    expect(storage.get).toHaveBeenCalledWith('co-9/proof.png');

    // ...but a platform user still cannot attach to a tenant product.
    const db2 = fakeDb();
    const { svc: svc2 } = service(db2);
    await expect(svc2.upload(platform, { entityTable: 'products', entityId: 'prod-9' }, file))
      .rejects.toThrow('Attachment target not found');
    expect(db2.calls[0].params).toEqual(['prod-9', 'platform-co', false]);
  });
});
