import { computeOpLine, opDeltas } from './old-gold-purchase.formula';

// Hand-computed from spec section 9.1.
describe('Old Gold Purchase line (spec 9.1)', () => {
  it('weight deduction: net, pure and amount', () => {
    const line = computeOpLine({
      grossWeight: '20', purity: '88', deductionMode: 'weight', deductionValue: '1.5', goldRate: '20500',
    });
    expect(line.netWeight).toBe('18.5000');  // 20 - 1.5
    expect(line.pureWeight).toBe('16.9583'); // 18.5 * 88 / 96
    expect(line.amount).toBe('347645.15');   // 16.9583 * 20500
  });
  it('percent deduction with full purity', () => {
    const line = computeOpLine({
      grossWeight: '10', purity: '96', deductionMode: 'percent', deductionValue: '5', goldRate: '20000',
    });
    expect(line.netWeight).toBe('9.5000');
    expect(line.pureWeight).toBe('9.5000');
    expect(line.amount).toBe('190000.00');
  });
});

describe('Old Gold Purchase posting (spec 9.1)', () => {
  it('unpaid remainder is owed TO the seller (negative delta); stock in at gross weight', () => {
    const l1 = computeOpLine({ grossWeight: '20', purity: '88', deductionMode: 'weight', deductionValue: '1.5', goldRate: '20500' });
    const l2 = computeOpLine({ grossWeight: '10', purity: '96', deductionMode: 'percent', deductionValue: '5', goldRate: '20000' });
    const deltas = opDeltas([l1, l2], '500000', 'scrap-1');
    expect(deltas.totalAmount).toBe('537645.15');
    expect(deltas.dAmount).toBe('-37645.15'); // 500000 - 537645.15: company owes the seller
    expect(deltas.stock).toEqual({ productId: 'scrap-1', dQty: '2', dWeight: '30.000' });
  });
  it('fully paid purchase has no balance effect', () => {
    const l1 = computeOpLine({ grossWeight: '10', purity: '96', deductionMode: 'percent', deductionValue: '5', goldRate: '20000' });
    expect(opDeltas([l1], '190000', 'scrap-1').dAmount).toBe('0.00');
  });
});
