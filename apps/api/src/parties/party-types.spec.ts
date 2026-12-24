import { readFileSync } from 'fs';
import { join } from 'path';
import { PartiesService } from './parties.service';
import {
  PartyTypesService, STANDARD_PARTY_TYPES, seedStandardPartyTypes, suggestPartyTypeCode,
} from './party-types.service';
import { actionForRoute, assertActionAccess, assertPanelAccess, hasRight } from '../auth/rights';
import { AuthedUser } from '../auth/auth.types';

// Party Types (owner, 16 Dec 2026): proper separate page, custom
// types, seeded standard four. System types renameable, never
// deletable; in-use custom types blocked with the party count;
// party type_ids <-> role flags kept in sync both ways.
function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: 'b1', sessionId: 's1', deviceId: null,
    isPlatform: false, roles: ['Manager'], rights, modules: [], pages: [], totpPending: false,
    ...extra,
  };
}
function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = flat.includes('INSERT INTO doc_counters') ? [{ last_no: 1 }] : handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}
const audit = () => ({ log: jest.fn(), logDiff: jest.fn() });
const typesSvc = (db: any, a: any = audit()) => new PartyTypesService(db as any, a as any);
const partiesSvc = (db: any, a: any = audit()) =>
  new PartiesService(db as any, a as any, { recordPartyOpening: jest.fn() } as any);

const MANAGER = user(['parties.view', 'parties.manage', 'parties.types.view', 'parties.types.manage']);
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const KARIGAR_ID = '22222222-2222-4222-8222-222222222222';

describe('party types rights gate', () => {
  it('route actions map to parties.types.*', () => {
    expect(actionForRoute('GET', '/api/party-types')).toBe('parties.types.view');
    expect(actionForRoute('GET', '/api/party-types/summary')).toBe('parties.types.view');
    expect(actionForRoute('POST', '/api/party-types')).toBe('parties.types.add');
    expect(actionForRoute('PATCH', '/api/party-types/abc')).toBe('parties.types.edit');
    expect(actionForRoute('DELETE', '/api/party-types/abc')).toBe('parties.types.delete');
    expect(actionForRoute('POST', '/api/party-types/abc/restore')).toBe('parties.types.restore');
    expect(actionForRoute('GET', '/api/party-types/abc/history')).toBe('parties.types.view');
  });

  it('parties.manage alone does not manage types; types.manage implies every action', () => {
    const partiesOnly = user(['parties.view', 'parties.manage']);
    expect(hasRight(partiesOnly, 'parties.types.add')).toBe(false);
    expect(() => assertActionAccess(partiesOnly, 'POST', '/api/party-types')).toThrow(/parties\.types\.add/);
    const typeManager = user(['parties.types.manage']);
    for (const a of ['view', 'add', 'edit', 'delete', 'restore']) {
      expect(hasRight(typeManager, `parties.types.${a}`)).toBe(true);
    }
    // ...and does not leak into the Parties page grant.
    expect(hasRight(typeManager, 'parties.view')).toBe(false);
    const revoked = user(['parties.types.manage'], { revokedRights: ['parties.types.delete'] });
    expect(hasRight(revoked, 'parties.types.delete')).toBe(false);
    // Package gate: parties.* rights ride the party_accounts module.
    expect(hasRight(user(['parties.types.manage'], { modules: ['products'] }), 'parties.types.add')).toBe(false);
    expect(hasRight(user(['parties.types.manage'], { modules: ['party_accounts'] }), 'parties.types.add')).toBe(true);
  });

  it('picker exception: live list with parties.view/manage, deleted list needs types.view', async () => {
    const picker = user(['parties.view']);
    expect(() => assertActionAccess(picker, 'GET', '/api/party-types')).not.toThrow();
    expect(() => assertActionAccess(picker, 'GET', '/api/party-types?search=kar')).not.toThrow();
    expect(() => assertActionAccess(picker, 'GET', '/api/party-types?deleted=1')).toThrow(/parties\.types\.view/);
    expect(() => assertActionAccess(picker, 'GET', '/api/party-types/summary')).toThrow(/parties\.types\.view/);
    await expect(typesSvc(fakeDb()).list(picker)).resolves.toEqual([]);
    await expect(typesSvc(fakeDb()).list(picker, '', true)).rejects.toThrow(/parties\.types\.view/);
    await expect(typesSvc(fakeDb()).list(user(['parties.manage']))).resolves.toEqual([]);
    await expect(typesSvc(fakeDb()).list(user([]))).rejects.toThrow(/parties\.types\.view/);
    await expect(typesSvc(fakeDb()).list(user(['parties.types.view']), '', true)).resolves.toEqual([]);
  });

  it('Owner viewing stands, operations refused (panel + service)', async () => {
    const owner = user(['*'], { roles: ['Owner'] });
    expect(() => assertPanelAccess(owner, 'GET', '/api/party-types')).not.toThrow();
    expect(() => assertPanelAccess(owner, 'POST', '/api/party-types')).toThrow(/do not run operations/);
    expect(() => assertPanelAccess(owner, 'DELETE', '/api/party-types/abc')).toThrow(/do not run operations/);
    await expect(typesSvc(fakeDb()).list(owner, '', true)).resolves.toEqual([]);
    await expect(typesSvc(fakeDb(() => [{ total: 4, custom: 0, deleted: 0, in_use: 0 }])).summary(owner))
      .resolves.toEqual({ total: 4, custom: 0, deleted: 0, in_use: 0 });
    await expect(typesSvc(fakeDb()).create(owner, { name: 'Karigar' })).rejects.toThrow(/do not run operations/);
  });
});

describe('party types create / update', () => {
  it('suggested code from name, unique against taken codes', () => {
    expect(suggestPartyTypeCode('Karigar', [])).toBe('KAR');
    expect(suggestPartyTypeCode('Scrap Dealer', [])).toBe('SD');
    expect(suggestPartyTypeCode('Karigar', ['KAR'])).toBe('KAR2');
    expect(suggestPartyTypeCode('Karigar', ['kar', 'KAR2'])).toBe('KAR3');
    expect(suggestPartyTypeCode('Vendor/Supplier', [])).toBe('VS');
  });

  it('blank code generates a unique suggested code; typed code stored upper-case', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT code FROM party_types')) return [{ code: 'KAR' }];
      if (sql.startsWith('INSERT INTO party_types')) return [{ id: 't1' }];
      return [];
    });
    await expect(typesSvc(db).create(MANAGER, { name: 'Karigar' })).resolves.toEqual({ id: 't1', code: 'KAR2' });
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO party_types'))!;
    expect(insert.params).toEqual(['c1', 'Karigar', 'KAR2']);

    const db2 = fakeDb((sql) => (sql.startsWith('INSERT INTO party_types') ? [{ id: 't2' }] : []));
    await expect(typesSvc(db2).create(MANAGER, { name: 'Scrap Dealer', code: ' scrap ' }))
      .resolves.toEqual({ id: 't2', code: 'SCRAP' });
  });

  it('validation: name required/max 80, code format, duplicate name/code named clearly', async () => {
    await expect(typesSvc(fakeDb()).create(MANAGER, { name: '  ' })).rejects.toThrow(/Name is required/);
    await expect(typesSvc(fakeDb()).create(MANAGER, { name: 'x'.repeat(81) })).rejects.toThrow(/80 characters/);
    await expect(typesSvc(fakeDb()).create(MANAGER, { name: 'Karigar', code: 'bad code!' }))
      .rejects.toThrow(/Code must be/);
    const dupName = fakeDb((sql) => (sql.includes('lower(name) = lower') ? [{ name: 'Karigar', code: 'KAR' }] : []));
    await expect(typesSvc(dupName).create(MANAGER, { name: 'karigar' }))
      .rejects.toThrow(/Party type "karigar" already exists/);
    const dupCode = fakeDb((sql) => (sql.includes('lower(name) = lower') ? [{ name: 'Karigar', code: 'KAR' }] : []));
    await expect(typesSvc(dupCode).create(MANAGER, { name: 'Artisan', code: 'kar' }))
      .rejects.toThrow(/Code "KAR" is already used by party type "Karigar"/);
  });

  it('system type rename allowed, audit diff field-by-field, system_key never written', async () => {
    const a = audit();
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT * FROM party_types')) {
        return [{ id: 't1', name: 'Customer', code: 'CUS', system_key: 'customer', is_system: true }];
      }
      return [];
    });
    await expect(typesSvc(db, a).update(MANAGER, 't1', { name: 'Client' })).resolves.toEqual({ ok: true });
    const update = db.calls.find((c) => c.sql.startsWith('UPDATE party_types SET name'))!;
    expect(update.sql).not.toContain('system_key');
    expect(update.params).toEqual(['t1', 'Client', 'CUS', 'c1']);
    expect(a.logDiff).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ entityTable: 'party_types', entityId: 't1' }),
      expect.anything(), expect.anything(), ['name', 'code'],
    );
  });
});

describe('party types delete / restore guards', () => {
  it('system type delete blocked', async () => {
    const db = fakeDb((sql) => (sql.startsWith('SELECT name, is_system')
      ? [{ name: 'Customer', is_system: true }] : []));
    await expect(typesSvc(db).softDelete(MANAGER, 't1', 'cleanup'))
      .rejects.toThrow(/"Customer" is a standard party type and cannot be deleted/);
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE party_types SET deleted_at'))).toBe(false);
  });

  it('in-use custom type blocked naming the party count', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT name, is_system')) return [{ name: 'Karigar', is_system: false }];
      if (sql.includes('COUNT(*)')) return [{ n: 3 }];
      return [];
    });
    await expect(typesSvc(db).softDelete(MANAGER, 't1', 'cleanup'))
      .rejects.toThrow(/Party type "Karigar" is used by 3 parties\. Remove it from those parties/);
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE party_types SET deleted_at'))).toBe(false);
  });

  it('unused custom type deletes with reason + audit; restore blocked when name reused', async () => {
    const a = audit();
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT name, is_system')) return [{ name: 'Karigar', is_system: false }];
      if (sql.includes('COUNT(*)')) return [{ n: 0 }];
      if (sql.startsWith('UPDATE party_types SET deleted_at')) return [{ id: 't1' }];
      return [];
    });
    await expect(typesSvc(db, a).softDelete(MANAGER, 't1', 'no longer used')).resolves.toEqual({ ok: true });
    expect(a.log).toHaveBeenCalledWith(expect.anything(),
      expect.objectContaining({ action: 'delete', reason: 'no longer used' }));

    const reused = fakeDb((sql) => {
      if (sql.startsWith('SELECT name, code FROM party_types')) return [{ name: 'Karigar', code: 'KAR' }];
      if (sql.includes('lower(name) = lower')) return [{ name: 'Karigar', code: 'KAR2' }];
      return [];
    });
    await expect(typesSvc(reused).restore(MANAGER, 't1'))
      .rejects.toThrow(/Party type "Karigar" already exists/);
  });
});

describe('party type_ids <-> flag sync', () => {
  const typeRows = [
    { id: CUSTOMER_ID, name: 'Customer', system_key: 'customer' },
    { id: KARIGAR_ID, name: 'Karigar', system_key: null },
  ];

  it('create with type_ids: join set exactly, flags synced from system types', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('INSERT INTO parties')) return [{ id: 'p1' }];
      if (sql.includes('FROM party_types') && sql.includes('ANY')) return typeRows;
      return [];
    });
    await partiesSvc(db).create(MANAGER, {
      name: 'Ali', type_ids: [CUSTOMER_ID, KARIGAR_ID], is_vendor: true, // flag ignored, types win
    });
    const joins = db.calls.filter((c) => c.sql.startsWith('INSERT INTO party_party_types'));
    expect(joins.map((c) => c.params)).toEqual([['p1', CUSTOMER_ID, 'c1'], ['p1', KARIGAR_ID, 'c1']]);
    const flagUpdate = db.calls.find((c) => c.sql.startsWith('UPDATE parties SET is_customer'))!;
    expect(flagUpdate.params).toEqual(['p1', true, false, false, false, 'c1']);
  });

  it('create with unknown/foreign type id refused, nothing joined', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('INSERT INTO parties')) return [{ id: 'p1' }];
      if (sql.includes('ANY')) return [typeRows[0]]; // second id not in this company
      return [];
    });
    await expect(partiesSvc(db).create(MANAGER, { name: 'Ali', type_ids: [CUSTOMER_ID, KARIGAR_ID] }))
      .rejects.toThrow(/party types were not found/);
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO party_party_types'))).toBe(false);
    await expect(partiesSvc(fakeDb()).create(MANAGER, { name: 'Ali', type_ids: ['not-a-uuid'] as any }))
      .rejects.toThrow(/list of party type ids/);
  });

  it('legacy create with flags only: system joins follow flags', async () => {
    const db = fakeDb((sql) => (sql.startsWith('INSERT INTO parties') ? [{ id: 'p1' }] : []));
    await partiesSvc(db).create(MANAGER, { name: 'Ali', is_customer: true, is_refiner: true });
    const joins = db.calls.filter((c) => c.sql.startsWith('INSERT INTO party_party_types'));
    expect(joins.map((c) => c.params[2])).toEqual(['customer', 'refiner']);
    expect(db.calls.some((c) => c.sql.startsWith('DELETE FROM party_party_types'))).toBe(true); // false flags
  });

  it('update with type_ids replaces join exactly and resyncs flags', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT * FROM parties')) return [{ id: 'p1', name: 'Ali', is_vendor: true }];
      if (sql.includes('ANY')) return [typeRows[1]]; // Karigar only now
      if (sql.includes('SELECT pt.name')) return [{ name: 'Vendor/Supplier' }];
      return [];
    });
    const res: any = await partiesSvc(db).update(MANAGER, 'p1', { type_ids: [KARIGAR_ID] });
    expect(res.changed).toContain('type_ids');
    expect(db.calls.some((c) => c.sql.startsWith('DELETE FROM party_party_types WHERE party_id'))).toBe(true);
    const flagUpdate = db.calls.find((c) => c.sql.startsWith('UPDATE parties SET is_customer'))!;
    expect(flagUpdate.params).toEqual(['p1', false, false, false, false, 'c1']);
  });

  it('legacy flags-only update (one-click enable role) leaves custom joins untouched', async () => {
    const db = fakeDb((sql) => {
      if (sql.startsWith('SELECT * FROM parties')) return [{ id: 'p1', name: 'Ali', is_customer: false }];
      return [];
    });
    await partiesSvc(db).update(MANAGER, 'p1', { is_customer: true });
    const joins = db.calls.filter((c) => /^(INSERT INTO|DELETE FROM) party_party_types/.test(c.sql));
    // Only the customer system join is inserted; no wholesale join
    // delete that would wipe custom types.
    expect(joins).toHaveLength(1);
    expect(joins[0].sql).toContain("pt.system_key = $3");
    expect(joins[0].params).toEqual(['p1', 'c1', 'customer']);
  });

  it('list and picker rows carry type_ids/type_names, company-scoped', async () => {
    const db = fakeDb();
    await partiesSvc(db).list(MANAGER);
    expect(db.calls[0].sql).toContain('AS type_ids');
    expect(db.calls[0].sql).toContain('AS type_names');
    expect(db.calls[0].sql).toContain('ppt.company_id = p.company_id');
    const pickerDb = fakeDb();
    await partiesSvc(pickerDb).list(MANAGER, '', 50, 0, false, true);
    expect(pickerDb.calls[0].sql).toContain('AS type_ids');
    expect(pickerDb.calls[0].sql).toContain('AS type_names');
  });
});

describe('standard types seeding', () => {
  it('seedStandardPartyTypes inserts the standard four idempotently per company', async () => {
    const calls: { sql: string; params: any[] }[] = [];
    const client = {
      query: async (sql: string, params: any[]) => {
        calls.push({ sql: sql.replace(/\s+/g, ' '), params });
        return { rows: [], rowCount: 1 };
      },
    };
    await seedStandardPartyTypes(client, 'c9');
    expect(calls.map((c) => c.params)).toEqual([
      ['c9', 'Customer', 'CUS', 'customer'],
      ['c9', 'Vendor/Supplier', 'VEN', 'vendor'],
      ['c9', 'Refiner', 'REF', 'refiner'],
      ['c9', 'Bullion dealer', 'BUL', 'bullion_dealer'],
    ]);
    for (const c of calls) expect(c.sql).toContain('WHERE NOT EXISTS');
    expect(STANDARD_PARTY_TYPES.map((t) => t.flag))
      .toEqual(['is_customer', 'is_vendor', 'is_refiner', 'is_bullion_dealer']);
  });
});

describe('migration 0059 shape (SQL compile/test-verified only)', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0059_party_types.sql'), 'utf8',
  );
  const seed = readFileSync(
    join(__dirname, '../../../../db/seeds/0003_role_templates.sql'), 'utf8',
  );

  it('tables, live-unique name/code, system_key unique, RLS on both', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS party_types');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS party_party_types');
    expect(sql).toContain('PRIMARY KEY (party_id, party_type_id)');
    expect(sql).toContain('(company_id, lower(name)) WHERE deleted_at IS NULL');
    expect(sql).toContain('(company_id, lower(code)) WHERE deleted_at IS NULL');
    expect(sql).toContain('(company_id, system_key) WHERE system_key IS NOT NULL');
    expect(sql.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(2);
  });

  it('seeds standard four per company and backfills join from flags', () => {
    for (const k of ['customer', 'vendor', 'refiner', 'bullion_dealer']) {
      expect(sql).toContain(`'${k}'`);
    }
    expect(sql).toContain("pt.system_key = 'customer'       AND p.is_customer");
    expect(sql).toContain("pt.system_key = 'bullion_dealer' AND p.is_bullion_dealer");
    expect(sql).toContain('INSERT INTO party_party_types (party_id, party_type_id, company_id)');
  });

  it('rights from parties.manage; employee rights untouched; templates carry types rights', () => {
    expect(sql).toContain("ARRAY['parties.types.manage', 'parties.types.view']");
    expect(sql).toContain("WHERE rr.right_key = 'parties.manage'");
    const body = sql.replace(/--.*$/gm, '');
    expect(body).not.toContain('employee_rights');
    expect(seed.match(/'parties\.types\.manage'/g)).toHaveLength(1); // Manager only (0061: Cashier view-only)
    expect(seed.match(/'parties\.types\.view'/g)).toHaveLength(2);
  });

  it('package page follows Parties page into plans, companies and snapshots', () => {
    expect(sql).toContain("'party_accounts.types'");
    expect(sql).toContain('INSERT INTO plan_pages');
    expect(sql).toContain('INSERT INTO company_pages');
    expect(sql).toContain('UPDATE branch_subscriptions');
    expect(sql).toContain('UPDATE company_subscriptions');
  });
});
