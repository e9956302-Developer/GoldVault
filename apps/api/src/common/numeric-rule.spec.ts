import * as fs from 'fs';
import * as path from 'path';
import { dMul, dRound, MONEY_SCALE, GOLD_SCALE } from '../posting/dec';
import { validateNumericPayload } from './validate';

describe('numeric rule: gold 3dp, money integer, .5 up (owner 16 Dec 2026)', () => {
  it('scales', () => { expect(GOLD_SCALE).toBe(3); expect(MONEY_SCALE).toBe(0); });
  it('calculated money rounds nearest rupee, .5 up', () => {
    expect(dRound('100.5', 0)).toBe('101');
    expect(dRound('100.4', 0)).toBe('100');
    expect(dRound('2.5', 0)).toBe('3'); // half-up, not half-even
    expect(dMul('1.234', '450000', 0)).toBe('555300');
    expect(dMul('0.001', '500', 0)).toBe('1'); // 0.5 -> 1
  });
  it('gold rounding stays half-even at 3dp (desktop parity)', () => {
    expect(dRound('1.2345', 3)).toBe('1.234');
    expect(dRound('1.2355', 3)).toBe('1.236');
  });
  it('guard: paisa refused everywhere, signed opening integer', () => {
    expect(validateNumericPayload({ salary: '50000.50' }, '/api/hr')).toEqual(['Salary must be a whole number (no paisa)']);
    expect(validateNumericPayload({ lines: [{ gold: '-5.255', amount: '-1000.50' }] }, '/api/openings/balances'))
      .toEqual(['Line 1 Amount must be a whole number (no paisa)']);
    expect(validateNumericPayload({ gold: '1.2345' }, '/api/gold-cash')).toEqual(['Gold can have at most 3 decimal places']);
  });
  it('guard: impurity/div/multiplication factors integer; other factors capped 3dp', () => {
    expect(validateNumericPayload({ div_factor: '96.5', mulFactor: '1.5', waste: '0.1234', impurity: '92.5', per_gram_lab: '10.5' }, '/api/products'))
      .toEqual(expect.arrayContaining([
        'Div factor must be a whole number',
        'Multiplication factor must be a whole number',
        'Waste can have at most 3 decimal places',
        'Impurity factor must be a whole number',
        'Labour per gram must be a whole number (no paisa)',
      ]));
    expect(validateNumericPayload({ div_factor: '96', mul_factor: '4', impurity: '4', per_gram_lab: '250' }, '/api/products')).toEqual([]);
    // Impurity factor is true impurity out of 96: 0..96 only (owner, 16 Dec 2026).
    expect(validateNumericPayload({ impurity: '97' }, '/api/products')).toEqual(['Impurity factor cannot be more than 96']);
    expect(validateNumericPayload({ lines: [{ impurityFactor: '120' }] }, '/api/gold-cast')).toEqual(['Line 1 Impurity factor cannot be more than 96']);
    expect(validateNumericPayload({ lines: [{ labourRate: '3.123', polishRate: '6.1234', purityFactor: '92.5', wastePerTen: '0.5' }] }, '/api/jewellery-order'))
      .toEqual([
        'Line 1 Polish rate can have at most 3 decimal places',
        'Line 1 Impurity factor must be a whole number',
      ]);
    expect(validateNumericPayload({ workshop_wastage_rate: '1.2345' }, '/api/companies'))
      .toEqual(['Workshop wastage rate can have at most 3 decimal places']);
    expect(validateNumericPayload({ labourRate: '3.125', divFactor: '96' }, '/api/jewellery-order')).toEqual([]);
  });
  it('migration 0056 rounds factor storage to 3dp and tightens scale', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../../../../db/migrations/0056_factor_cap_3dp.sql'), 'utf8');
    for (const col of ['div_factor', 'mul_factor', 'waste_per_ten', 'purity_factor', 'polish_rate', 'labour_rate', 'workshop_wastage_rate']) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain('round(%I, 3)');
    expect(sql).toContain('TYPE numeric(%s,3)');
    expect(sql).toContain('numeric_rule_migration_log');
  });
  it('migration 0054 rounds money integer + gold 3dp, logs, idempotent shape', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../../../../db/migrations/0054_numeric_rule_3dp_integer_money.sql'), 'utf8');
    expect(sql).toContain('numeric_rule_migration_log');
    expect(sql).toContain("column_name NOT IN ('qty','received_qty')");
    expect(sql).toContain('round(%I, %s)');
  });
});
