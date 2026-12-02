import { computeSaleLine, saleTotals } from './ready-made-sale.formula';

// Hand-computed from spec section 9.2.
describe('Ready-made Sale line (spec 9.2)', () => {
  it('price = pure weight x rate + labour + stones - discount', () => {
    const line = computeSaleLine({
      stockItemId: 'i1', tagNo: 'T-1', netWeight: '10', purity: '92', goldRate: '20500',
      labour: '5000', stoneCharges: '2000', discount: '1000',
    });
    expect(line.pureWeight).toBe('9.5833');    // 10 * 92 / 96
    expect(line.goldValue).toBe('196457.65');  // 9.5833 * 20500
    expect(line.lineTotal).toBe('202457.65');  // + 5000 + 2000 - 1000
  });
  it('shortfall becomes a receivable (positive delta)', () => {
    const line = computeSaleLine({
      stockItemId: 'i1', tagNo: 'T-1', netWeight: '10', purity: '92', goldRate: '20500',
      labour: '5000', stoneCharges: '2000', discount: '1000',
    });
    const totals = saleTotals([line], '200000');
    expect(totals.totalAmount).toBe('202457.65');
    expect(totals.discountTotal).toBe('1000.00');
    expect(totals.dAmount).toBe('2457.65');
  });
  it('full payment leaves no balance effect', () => {
    const line = computeSaleLine({
      stockItemId: 'i1', tagNo: 'T-1', netWeight: '10', purity: '96', goldRate: '20000',
      labour: '0', stoneCharges: '0', discount: '0',
    });
    expect(saleTotals([line], '200000').dAmount).toBe('0.00');
  });
});
