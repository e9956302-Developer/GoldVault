import * as fs from 'fs';
import * as path from 'path';
import { ProductsService, STANDARD_CATEGORY_CODES } from './products.service';
import {
  categoryFamilyLetters, isReplaceableStandardCode, oldSuggestedCategoryCode, suggestCategoryCode,
} from './category-code';
import { assertActionAccess } from '../auth/rights';
import { AuthedUser } from '../auth/auth.types';

// Category codes 2 letters + 1 digit (owner, 16 Dec 2026): fixed
// standard codes, family suggestion for new categories (Bacha Ring
// -> RG2), migration 0053 recodes only blank/old codes on exact
// standard names and preserves custom codes.
function user(rights: string[]): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: null, sessionId: 's1', deviceId: null,
    isPlatform: false, roles: ['Manager'], rights, modules: [], pages: [], totpPending: false,
  };
}
function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}
const svc = (db: any) => new ProductsService(db as any, { log: jest.fn(), logDiff: jest.fn() } as any);

describe('standard category codes', () => {
  it('fixed owner codes, all 2 letters + digit, unique', () => {
    expect(STANDARD_CATEGORY_CODES).toEqual([
      { name: 'Ring', code: 'RG1' }, { name: 'Necklace', code: 'NK1' },
      { name: 'Bangle', code: 'BG1' }, { name: 'Bracelet', code: 'BR1' },
      { name: 'Earrings', code: 'ER1' }, { name: 'Set', code: 'ST1' },
      { name: 'Chain', code: 'CH1' }, { name: 'Pendant', code: 'PD1' },
      { name: 'Anklet', code: 'AN1' }, { name: 'Nose Pin', code: 'NP1' },
      { name: 'Other', code: 'OT1' },
    ]);
    for (const { code } of STANDARD_CATEGORY_CODES) expect(code).toMatch(/^[A-Z]{2}[0-9]$/);
    expect(new Set(STANDARD_CATEGORY_CODES.map((c) => c.code)).size).toBe(11);
  });
});

describe('family suggestion logic', () => {
  it('standard family word at the end decides the letters', () => {
    expect(categoryFamilyLetters('Bacha Ring')).toBe('RG');
    expect(categoryFamilyLetters('Ladies Bangles')).toBe('BG');
    expect(categoryFamilyLetters('Bridal Set')).toBe('ST');
    expect(categoryFamilyLetters('Gold Nose Pin')).toBe('NP');
    expect(categoryFamilyLetters('Nose Pin')).toBe('NP');
    expect(categoryFamilyLetters('Earring')).toBe('ER');
  });
  it('non-standard: initials, else first letter + next consonant', () => {
    expect(categoryFamilyLetters('Bridal Jhumka')).toBe('BJ');
    expect(categoryFamilyLetters('Payal')).toBe('PY');
    expect(categoryFamilyLetters('Kada')).toBe('KD');
  });
  it('next free digit in family, case-insensitive, past 9', () => {
    expect(suggestCategoryCode('Bacha Ring', ['RG1'])).toBe('RG2');
    expect(suggestCategoryCode('Gents Ring', ['rg1', 'RG2', 'BG1'])).toBe('RG3');
    expect(suggestCategoryCode('Ring', [])).toBe('RG1');
    expect(suggestCategoryCode('Ring', ['RG1', 'RG2', 'RG3', 'RG4', 'RG5', 'RG6', 'RG7', 'RG8', 'RG9']))
      .toBe('RG10');
    expect(suggestCategoryCode('Bridal Set', ['ST1'])).toBe('ST2');
  });
  it('replaceable = blank or old auto code only; custom preserved', () => {
    expect(oldSuggestedCategoryCode('Nose Pin')).toBe('NOSEPIN');
    expect(isReplaceableStandardCode('Ring', null)).toBe(true);
    expect(isReplaceableStandardCode('Ring', '  ')).toBe(true);
    expect(isReplaceableStandardCode('Ring', 'ring')).toBe(true);
    expect(isReplaceableStandardCode('Ring', 'MYCODE')).toBe(false);
    expect(isReplaceableStandardCode('Ring', 'RG1')).toBe(false);
  });
});

describe('suggested-code endpoint service + guard', () => {
  it('returns family + next digit from live company codes, tenant-scoped', async () => {
    const db = fakeDb((sql) => (sql.includes('SELECT code FROM product_categories')
      ? [{ code: 'RG1' }, { code: 'BG1' }] : []));
    await expect(svc(db).suggestedCategoryCode(user(['products.categories.add']), 'Bacha Ring'))
      .resolves.toEqual({ name: 'Bacha Ring', family: 'RG', code: 'RG2' });
    const q = db.calls.find((c) => c.sql.includes('SELECT code FROM product_categories'))!;
    expect(q.sql).toContain('company_id = $1');
    expect(q.params[0]).toBe('c1');
  });
  it('add/edit holders pass the route guard without view; others refused', () => {
    expect(() => assertActionAccess(
      user(['products.categories.add']), 'GET', '/api/product-categories/suggested-code?name=Ring',
    )).not.toThrow();
    expect(() => assertActionAccess(
      user(['products.view']), 'GET', '/api/product-categories/suggested-code?name=Ring',
    )).toThrow(/products\.categories\.view/);
  });
  it('create without code auto-assigns under advisory lock; sent code kept', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('SELECT code FROM product_categories')) return [{ code: 'RG1' }];
      if (sql.includes('INSERT INTO product_categories')) return [{ id: 'c9' }];
      return [];
    });
    await expect(svc(db).createCategory(user(['products.categories.add']), 'Bacha Ring'))
      .resolves.toEqual({ id: 'c9', name: 'Bacha Ring', code: 'RG2' });
    expect(db.calls.some((c) => c.sql.includes('pg_advisory_xact_lock'))).toBe(true);
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO product_categories'))!;
    expect(insert.params).toEqual(['c1', 'Bacha Ring', 'RG2']);
    await expect(svc(db).createCategory(user(['products.categories.add']), 'Custom', 'zz9'))
      .resolves.toMatchObject({ code: 'ZZ9' });
  });
});

describe('migration 0053', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '../../../../db/migrations/0053_category_codes_two_letters_digit.sql'), 'utf8',
  );
  it('carries all fixed codes and the preservation rule', () => {
    for (const { name, code } of STANDARD_CATEGORY_CODES) {
      expect(sql).toContain(`'${name}'`);
      expect(sql).toContain(`'${code}'`);
    }
    // Only blank or old auto code on exact standard name is recoded.
    expect(sql).toContain("lower(c.name) = lower(s.name)");
    expect(sql).toContain("c.code IS NULL OR btrim(c.code) = '' OR upper(btrim(c.code)) = s.old_code");
    // Never take a code held by another live category in the company.
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('other.company_id = c.company_id');
    expect(sql).toContain('lower(other.code) = lower(cand.new_code)');
    // Company-unique live code index re-asserted.
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS product_categories_live_code');
    expect(sql).toContain('(company_id, lower(code))');
  });
});
