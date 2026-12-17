import { SharingService } from './sharing.service';

/**
 * Tenant-isolation sweep (Lane C3): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so sharing must gate explicitly. The shared
 * library is the ONE intentional cross-company read (owner switch + item
 * flag + share-out grant + receive-in grant); publish/unpublish/recategorise
 * act on the caller's own products only, an import writes only into the
 * caller's company from a legitimately visible source, and platform grants
 * stay SaaS-admin-only.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: ['sharing'], pages: [], totpPending: false,
};
const platform: any = { ...user, employeeId: 'saas-1', companyId: 'co-platform', isPlatform: true };

type Handler = (sql: string, params: any[]) => any[] | undefined;

function fakeDb(handler: Handler = () => undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const record = (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    return handler(flat, params);
  };
  return {
    calls,
    // planFlagEnabled reads the subscription snapshot: no rows = grandfathered.
    platformQuery: jest.fn(async (sql: string, params: any[] = []) =>
      sql.includes('company_subscriptions') ? [] : (record(sql, params) ?? [])),
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const rows = record(sql, params) ?? [];
        return { rows, rowCount: rows.length };
      },
    })),
    // Settings/grant writes audit in-transaction (Lane C).
    withTransaction: jest.fn(async (fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const rows = record(sql, params) ?? [];
        return { rows, rowCount: rows.length };
      },
    })),
  };
}

function service(db: any, storage: any = {}) {
  return new SharingService(db as any, { log: jest.fn(), logDiff: jest.fn() } as any, storage as any);
}

describe('sharing tenant isolation', () => {
  it('flag (publish/unpublish/recategorise) updates own-company products only', async () => {
    const db = fakeDb((sql) => (sql.startsWith('UPDATE products') ? [{ id: 'p-1', name: 'Ring' }] : undefined));
    await service(db).flag(user, { productId: 'p-1', scope: 'cross', shared: true, category: 'Rings' });
    const update = db.calls.find((c) => c.sql.startsWith('UPDATE products'))!;
    expect(update.sql).toContain('company_id = $4');
    expect(update.params).toEqual([true, 'Rings', 'p-1', 'co-1']);
  });

  it('flag on another company\'s product is not found (gate returns no row)', async () => {
    const db = fakeDb(() => []);
    await expect(service(db).flag(user, { productId: 'foreign-p', scope: 'within', shared: false }))
      .rejects.toThrow('Product not found');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('library keeps the intentional cross-company read behind all four gates', async () => {
    const db = fakeDb(() => []);
    await service(db).library(user);
    const sql = db.calls[0].sql;
    expect(db.calls[0].params).toEqual(['co-1']);
    expect(sql).toContain('p.company_id = $1 AND p.share_within = true'); // own, within-company
    expect(sql).toContain('p.company_id <> $1 AND p.share_cross = true AND c.share_cross_company = true');
    expect(sql).toContain('gout.company_id = p.company_id');
    expect(sql).toContain('COALESCE(gout.can_share_out, false) = true');
    expect(sql).toContain('gin.company_id = $1');
    expect(sql).toContain('COALESCE(gin.can_receive_in, false) = true');
    expect(sql).toContain('a.company_id = p.company_id'); // photo belongs to the card's company
  });

  it('libraryPhoto refuses a card that is not visible, without touching attachments', async () => {
    const db = fakeDb(() => []);
    const storage = { get: jest.fn() };
    await expect(service(db, storage).libraryPhoto(user, 'foreign-p'))
      .rejects.toThrow('Design card not visible');
    expect(db.calls).toHaveLength(1);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('libraryPhoto reads the attachment from the source company only', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM products p')) return [{ id: 'p-9', company_id: 'co-2', photo_attachment_id: 'a-9', share_watermark: false, source_company_name: 'Other' }];
      if (sql.includes('FROM attachments')) return [{ storage_key: 'k', file_name: 'f.jpg', mime_type: 'image/jpeg' }];
      return undefined;
    });
    const photo = await service(db, { get: jest.fn(async () => Buffer.from('x')) }).libraryPhoto(user, 'p-9');
    expect(photo.fileName).toBe('f.jpg');
    const att = db.calls.find((c) => c.sql.includes('FROM attachments WHERE'))!;
    expect(att.sql).toContain('company_id = $2');
    expect(att.params).toEqual(['a-9', 'co-2', 'p-9']);
  });

  it('import refuses a source that is not legitimately shared with the caller', async () => {
    const db = fakeDb(() => []);
    await expect(service(db).importCard(user, 'foreign-p'))
      .rejects.toThrow('Design card not visible to your company');
    expect(db.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  it('import refuses the caller\'s own design', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM products p')
      ? [{ id: 'p-1', company_id: 'co-1', name: 'Ring' }] : undefined));
    await expect(service(db).importCard(user, 'p-1')).rejects.toThrow('already yours');
  });

  it('import copies photos from the source company and writes only into the caller company', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM products p')) return [{
        id: 'p-9', company_id: 'co-2', name: 'Ring', waste: 1, impurity: 2,
        per_gram_lab: 3, category: 'Rings', source_company_name: 'Other Co',
      }];
      if (sql.includes('FROM attachments')) return [{ storage_key: 'k1', file_name: 'f.jpg', mime_type: 'image/jpeg', caption: null }];
      if (sql.includes('FROM branches')) return [{ id: 'br-1' }];
      if (sql.includes('INSERT INTO doc_counters')) return [{ last_no: 7 }];
      if (sql.startsWith('INSERT INTO products')) return [{ id: 'new-p' }];
      return undefined;
    });
    const storage = { copyToCompany: jest.fn(async () => ({ storageKey: 'k2', sizeBytes: 10 })) };
    const out = await service(db, storage).importCard(user, 'p-9');
    expect(out).toEqual({ id: 'new-p', source: 'Other Co', sku: '7', sku_no: 7, home_branch_id: 'br-1' });
    const photos = db.calls.find((c) => c.sql.includes('FROM attachments WHERE'))!;
    expect(photos.sql).toContain('company_id = $2');
    expect(photos.params).toEqual(['p-9', 'co-2']); // source company, legitimately shared
    expect(storage.copyToCompany).toHaveBeenCalledWith('k1', 'co-1');
    for (const insert of db.calls.filter((c) => c.sql.startsWith('INSERT'))) {
      expect(insert.params[0]).toBe('co-1'); // created in caller company only
    }
  });

  it('company settings read/write are pinned to the caller company', async () => {
    const db = fakeDb((sql) => (sql.startsWith('SELECT share_')
      ? [{ share_within_company: true, share_cross_company: false, share_watermark: true }] : undefined));
    await service(db).updateCompanySettings(user, { shareWithinCompany: true });
    const update = db.calls.find((c) => c.sql.startsWith('UPDATE companies'))!;
    expect(update.sql).toContain('WHERE id = $1');
    expect(update.params[0]).toBe('co-1');
  });

  it('grants are platform-only; a company user cannot read or set them', async () => {
    const db = fakeDb();
    await expect(service(db).listGrants(user)).rejects.toThrow('Platform admin only');
    await expect(service(db).setGrant(user, { companyId: 'co-1', canShareOut: true, canReceiveIn: true }))
      .rejects.toThrow('Platform admin only');
    await expect(service(db).activity(user)).rejects.toThrow('Platform admin only');
    expect(db.calls).toHaveLength(0);
  });

  it('setGrant (platform) refuses an unknown target company', async () => {
    const db = fakeDb(() => []);
    await expect(service(db).setGrant(platform, { companyId: 'nope', canShareOut: false, canReceiveIn: false }))
      .rejects.toThrow('Company not found');
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO sharing_grants'))).toBe(false);
  });
});
