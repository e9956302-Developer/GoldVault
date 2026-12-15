import {
  normalizeNumeric, numericClassFor, validateNumericPayload,
  vAmount, vDec, vFactor, vGold, vInt, vRate, vWeight,
} from './validate';
import { NumericGuardInterceptor } from './numeric-guard.interceptor';

describe('numeric field checks (owner, 16 Dec 2026)', () => {
  it('normalises comma grouping, refuses text/exponents/booleans', () => {
    expect(normalizeNumeric('1,234.50')).toBe('1234.50');
    expect(normalizeNumeric('12,34')).toBeNull();
    expect(normalizeNumeric('abc')).toBeNull();
    expect(normalizeNumeric('1e5')).toBeNull();
    expect(normalizeNumeric(true)).toBeNull();
    expect(normalizeNumeric(NaN)).toBeNull();
    expect(normalizeNumeric(Infinity)).toBeNull();
    expect(vAmount('2,500', 'Price')).toBe('2500');
  });

  it('weight: max 3 decimals, no negative, sane ceiling', () => {
    expect(vWeight('11.664', 'Weight')).toBe('11.664');
    expect(() => vWeight('11.6645', 'Weight')).toThrow('Weight can have at most 3 decimal places');
    expect(() => vWeight('-1', 'Weight')).toThrow('Weight cannot be less than 0');
    expect(() => vWeight('99999999', 'Weight')).toThrow('Weight cannot be more than 10000000');
    expect(() => vWeight('0', 'Weight', { positive: true })).toThrow('Weight must be greater than 0');
  });

  it('amount: max 2 decimals; gold legs 4; rate > 0; factor div > 0', () => {
    expect(() => vAmount('100.999', 'Amount')).toThrow('Amount can have at most 2 decimal places');
    expect(vGold('1.2345', 'Gold')).toBe('1.2345');
    expect(() => vGold('1.23456', 'Gold')).toThrow('at most 4 decimal places');
    expect(() => vRate('0', 'Gold rate')).toThrow('Gold rate must be greater than 0');
    expect(() => vRate('-5', 'Gold rate')).toThrow('Gold rate must be greater than 0');
    expect(() => vFactor('0', 'Div factor', { positive: true })).toThrow('Div factor must be greater than 0');
    expect(() => vFactor('-0.5', 'Waste')).toThrow('Waste cannot be less than 0');
  });

  it('counts are whole numbers', () => {
    expect(vInt('12', 'Days')).toBe(12);
    expect(() => vInt('1.5', 'Days')).toThrow('Days must be a whole number');
    expect(() => vInt('x', 'Days')).toThrow('Days must be a whole number');
  });

  it('classifies fields and leaves ids/codes/phones alone', () => {
    expect(numericClassFor('castWeight')).toBe('weight');
    expect(numericClassFor('receiveAmount')).toBe('amount');
    expect(numericClassFor('goldRate')).toBe('rate');
    expect(numericClassFor('discountPercent')).toBe('pct');
    expect(numericClassFor('purity')).toBe('purity');
    expect(numericClassFor('div_factor')).toBe('divFactor');
    expect(numericClassFor('employeeLimit')).toBe('count');
    expect(numericClassFor('partyId')).toBeNull();
    expect(numericClassFor('sku')).toBeNull();
    expect(numericClassFor('mobile')).toBeNull();
    expect(numericClassFor('gold', '/api/openings/balances')).toBe('signedGold');
    expect(numericClassFor('amount', '/api/workshop/jobs')).toBe('gold');
  });

  it('sweep collects ALL errors together with field + rule, normalises commas', () => {
    const body: any = {
      waste: '-1', per_gram_lab: '10.999', div_factor: '0', name: 'Ring',
      lines: [{ castWeight: 'abc' }, { castWeight: '1.2345', amount: '1,000.50' }],
    };
    const errors = validateNumericPayload(body, '/api/products');
    expect(errors).toEqual(expect.arrayContaining([
      'Waste cannot be less than 0',
      'Per gram lab can have at most 2 decimal places',
      'Div factor must be greater than 0',
      'Line 1 Cast weight must be a number',
      'Line 2 Cast weight can have at most 3 decimal places',
    ]));
    expect(body.lines[1].amount).toBe('1000.50');
  });

  it('signed opening balances pass; negative document legs refused', () => {
    expect(validateNumericPayload({ lines: [{ gold: '-5.25', amount: '-1000' }] }, '/api/openings/balances')).toEqual([]);
    expect(validateNumericPayload({ gold1: '-5' }, '/api/gold-cash')).toEqual(['Gold1 cannot be less than 0']);
    expect(validateNumericPayload({ discountPercent: '120' }, '/api/jewellery-order'))
      .toEqual(['Discount percent cannot be more than 100']);
    expect(validateNumericPayload({ purity: '97' }, '/api/old-gold-purchase'))
      .toEqual(['Purity cannot be more than 96']);
    expect(validateNumericPayload({ trialDays: '1.5', price: -1 }, '/api/subscriptions/plans'))
      .toEqual(expect.arrayContaining([
        'Trial days must be a whole number',
        'Price cannot be less than 0',
      ]));
  });

  it('guard interceptor refuses invalid payloads, passes valid ones', () => {
    const guard = new NumericGuardInterceptor();
    const ctx = (body: any, query: any = {}) => ({
      switchToHttp: () => ({ getRequest: () => ({ body, query, url: '/api/products' }) }),
    }) as any;
    const next = { handle: () => 'ok' } as any;
    expect(guard.intercept(ctx({ waste: '0.5' }), next)).toBe('ok');
    const thrown = (fn: () => unknown) => {
      try { fn(); } catch (err: any) { return err.getResponse().message; }
      throw new Error('expected throw');
    };
    expect(thrown(() => guard.intercept(ctx({ waste: '-2' }), next))).toEqual(['Waste cannot be less than 0']);
    expect(thrown(() => guard.intercept(ctx({}, { limit: 'x' }), next))).toEqual(['Limit must be a whole number']);
  });

  it('vDec required/empty behaviour unchanged', () => {
    expect(vDec('', 'Gold')).toBe('0');
    expect(() => vDec('', 'Gold', { required: true })).toThrow('Gold is required');
  });
});
