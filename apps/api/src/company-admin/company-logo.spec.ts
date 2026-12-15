import { CompanyLogoService, COMPANY_LOGO_MAX_BYTES } from './company-logo.service';
import { ModulesService } from '../modules/modules.service';
import { assertPanelAccess } from '../auth/rights';

/**
 * Company logo/icon (owner, 15 Dec 2026): upload/get/remove on
 * companies.logo_attachment_id + attachments (kind='logo'). Writes are
 * Owner / company_admin.manage only (revoke wins); reads are open to
 * every signed-in user of the company for the side-menu icon. Tenant
 * isolation is explicit company_id predicates (RLS not FORCEd).
 */

const base: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
  deviceId: null, isPlatform: false, roles: ['Cashier'], rights: [],
  revokedRights: [], modules: [], pages: [], totpPending: false,
};
const owner: any = { ...base, roles: ['Owner'], rights: ['*'] };
const manager: any = { ...base, roles: ['Manager'], rights: ['company_admin.manage'] };
const revokedManager: any = { ...manager, revokedRights: ['company_admin.manage'] };

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const pngFile = { originalname: 'My Logo.PNG', mimetype: 'image/png', size: png.length, buffer: png };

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
    put: jest.fn(async () => ({ storageKey: 'co-1/logo.png', sizeBytes: png.length })),
    get: jest.fn(async () => png),
    delete: jest.fn(async () => undefined),
  };
  const audit = { log: jest.fn(async () => undefined) };
  const svc = new CompanyLogoService(db as any, audit as any, storage as any);
  return { svc, storage, audit };
}

describe('company logo upload', () => {
  it('Owner uploads: attachment row, pointer update, old logo soft-deleted, audited', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('SELECT logo_attachment_id FROM companies')) return [{ logo_attachment_id: 'att-old' }];
      if (sql.startsWith('INSERT INTO attachments')) return [{ id: 'att-new' }];
      return [];
    });
    const { svc, storage, audit } = service(db);
    const res = await svc.upload(owner, pngFile);
    expect(res).toEqual({
      ok: true, logo_attachment_id: 'att-new', logo_url: '/company/logo',
      file_name: 'My Logo.png', mime_type: 'image/png', size_bytes: png.length,
    });
    expect(storage.put).toHaveBeenCalledWith('co-1', 'My Logo.png', png);
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO attachments'))!;
    expect(insert.sql).toContain("'companies'");
    expect(insert.sql).toContain("'logo'");
    expect(insert.params[0]).toBe('co-1');
    const pointer = db.calls.find((c) => c.sql.includes('UPDATE companies SET logo_attachment_id = $2'))!;
    expect(pointer.params).toEqual(['co-1', 'att-new']);
    const softDelete = db.calls.find((c) => c.sql.includes('UPDATE attachments SET deleted_at'))!;
    expect(softDelete.params).toEqual(['emp-1', 'att-old', 'co-1']);
    expect(audit.log).toHaveBeenCalledTimes(2);
    expect((audit.log.mock.calls[0] as any[])[1]).toMatchObject({
      entityTable: 'companies', fieldName: 'logo_attachment_id',
      oldValue: 'att-old', newValue: 'att-new',
    });
  });

  it('employee with company_admin.manage may upload; plain/revoked may not', async () => {
    const db = fakeDb((sql) => (sql.startsWith('INSERT') ? [{ id: 'att-1' }]
      : sql.includes('SELECT logo_attachment_id') ? [{ logo_attachment_id: null }] : []));
    const { svc, storage } = service(db);
    await expect(svc.upload(manager, pngFile)).resolves.toMatchObject({ ok: true });
    await expect(svc.upload(base, pngFile)).rejects.toThrow('Missing right: company_admin.manage');
    await expect(svc.upload(revokedManager, pngFile)).rejects.toThrow('Missing right: company_admin.manage');
    expect(storage.put).toHaveBeenCalledTimes(1);
  });

  it('validates type by magic bytes and size by buffer; SVG rejected', async () => {
    const { svc, storage } = service(fakeDb());
    await expect(svc.upload(owner, null)).rejects.toThrow('No logo file received');
    await expect(svc.upload(owner, { ...pngFile, buffer: Buffer.alloc(0) }))
      .rejects.toThrow('No logo file received');
    await expect(svc.upload(owner, { originalname: 'x.svg', mimetype: 'image/svg+xml', buffer: Buffer.from('<svg/>') }))
      .rejects.toThrow('PNG, JPEG or WebP');
    // Declared PNG but content is not a PNG (renamed file).
    await expect(svc.upload(owner, { ...pngFile, buffer: Buffer.from('not an image at all') }))
      .rejects.toThrow('PNG, JPEG or WebP');
    const big = Buffer.concat([png, Buffer.alloc(COMPANY_LOGO_MAX_BYTES)]);
    await expect(svc.upload(owner, { ...pngFile, size: 10, buffer: big }))
      .rejects.toThrow('2 MB');
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('accepts JPEG and WebP with canonical extensions', async () => {
    const db = fakeDb((sql) => (sql.startsWith('INSERT') ? [{ id: 'att-1' }]
      : sql.includes('SELECT logo_attachment_id') ? [{ logo_attachment_id: null }] : []));
    const { svc } = service(db);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
    await expect(svc.upload(owner, { originalname: 'a.jpeg', mimetype: 'image/jpeg', buffer: jpg }))
      .resolves.toMatchObject({ file_name: 'a.jpg', mime_type: 'image/jpeg' });
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(8)]);
    await expect(svc.upload(owner, { originalname: 'b.webp', mimetype: 'image/webp', buffer: webp }))
      .resolves.toMatchObject({ file_name: 'b.webp', mime_type: 'image/webp' });
  });

  it('cleans up the stored file when the transaction fails', async () => {
    const db = fakeDb(() => { throw new Error('db down'); });
    const { svc, storage } = service(db);
    await expect(svc.upload(owner, pngFile)).rejects.toThrow('db down');
    expect(storage.delete).toHaveBeenCalledWith('co-1/logo.png');
  });
});

describe('company logo get/remove', () => {
  it('any company user reads own logo; query is tenant-scoped', async () => {
    const db = fakeDb(() => [{
      id: 'att-1', storage_key: 'co-1/logo.png', file_name: 'logo.png', mime_type: 'image/png',
    }]);
    const { svc, storage } = service(db);
    const res = await svc.download(base); // plain cashier, no manage right
    expect(res.mimeType).toBe('image/png');
    expect(res.attachmentId).toBe('att-1');
    expect(db.calls[0].sql).toContain('a.company_id = c.id');
    expect(db.calls[0].sql).toContain("a.kind = 'logo'");
    expect(db.calls[0].params).toEqual(['co-1']);
    expect(storage.get).toHaveBeenCalledWith('co-1/logo.png');
  });

  it('unset/foreign logo reads as not set (placeholder), storage untouched', async () => {
    const { svc, storage } = service(fakeDb());
    await expect(svc.download(owner)).rejects.toThrow('Company logo not set');
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('remove clears pointer, soft-deletes with reason, audits; idempotent', async () => {
    const db = fakeDb((sql) => (sql.includes('SELECT logo_attachment_id')
      ? [{ logo_attachment_id: 'att-1' }] : []));
    const { svc, audit } = service(db);
    await expect(svc.remove(owner, 'Rebranding')).resolves.toEqual({
      ok: true, removed: true, logo_attachment_id: null, logo_url: null,
    });
    expect(db.calls.some((c) => c.sql.includes('logo_attachment_id = NULL'))).toBe(true);
    const softDelete = db.calls.find((c) => c.sql.includes('UPDATE attachments SET deleted_at'))!;
    expect(softDelete.params).toEqual(['emp-1', 'Rebranding', 'att-1', 'co-1']);
    expect(audit.log).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      fieldName: 'logo_attachment_id', oldValue: 'att-1', newValue: null, reason: 'Rebranding',
    }));

    const empty = service(fakeDb((sql) => (sql.includes('SELECT logo_attachment_id')
      ? [{ logo_attachment_id: null }] : [])));
    await expect(empty.svc.remove(manager)).resolves.toMatchObject({ removed: false });
    await expect(empty.svc.remove(base)).rejects.toThrow('Missing right: company_admin.manage');
  });

  it('panel gate: GET logo open to employees, writes management-only', () => {
    expect(() => assertPanelAccess(base, 'GET', '/api/company/logo')).not.toThrow();
    expect(() => assertPanelAccess(base, 'POST', '/api/company/logo')).toThrow(/not assigned/);
    expect(() => assertPanelAccess(base, 'DELETE', '/api/company/logo')).toThrow(/not assigned/);
    expect(() => assertPanelAccess(owner, 'POST', '/api/company/logo')).not.toThrow();
    expect(() => assertPanelAccess(manager, 'DELETE', '/api/company/logo')).not.toThrow();
  });
});

describe('company profile logo fields', () => {
  function profileDb(logoId: string | null) {
    return fakeDb((sql) => {
      if (sql.includes('FROM companies c')) {
        return [{ id: 'co-1', name: 'Gujrat Jewellers', logo_attachment_id: logoId }];
      }
      return [];
    });
  }

  it('returns logo_attachment_id + logo_url when set, nulls when unset', async () => {
    const withLogo = new ModulesService(profileDb('att-1') as any, {} as any, {} as any, {} as any);
    const res: any = await withLogo.myCompanyProfile(owner);
    expect(res.company.logo_attachment_id).toBe('att-1');
    expect(res.company.logo_url).toBe('/company/logo');

    const without = new ModulesService(profileDb(null) as any, {} as any, {} as any, {} as any);
    const res2: any = await without.myCompanyProfile(owner);
    expect(res2.company.logo_attachment_id).toBeNull();
    expect(res2.company.logo_url).toBeNull();
  });
});
