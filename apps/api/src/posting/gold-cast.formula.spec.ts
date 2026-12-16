import { computeGoldCastLine, goldCastDeltas } from './gold-cast.formula';

// Line chain (owner ruling, 16 Dec 2026): Impurity factor is TRUE impurity
// out of 96; Net = Round(Total * (96 - ImpurityFactor) / 96, 3). Posting
// deltas under the owner decision of 4 Dec 2026: Gold Cast charges no
// labour and never moves the party's amount balance.
describe('GoldCast line chain', () => {
  it('worked example: cast 10, waste/10g 0.500, impurity 4', () => {
    const line = computeGoldCastLine({
      productId: 'p1', castWeight: '10', wastePerTen: '0.5', impurityFactor: '4', goldRate: '0',
    });
    expect(line.waste).toBe('0.500');        // 10/10 * 0.5
    expect(line.totWeight).toBe('10.500');
    expect(line.netWeight).toBe('10.063');   // Round(10.5 * 92 / 96, 3) = Round(10.0625, 3), half-up per owner example
    expect(line.impurityWeight).toBe('0.437'); // 10.500 - 10.063, so Net + Impurity = Total
  });
  it('impurity 0 is pure: net equals total', () => {
    const line = computeGoldCastLine({
      productId: 'p1', castWeight: '10', wastePerTen: '0.5', impurityFactor: '0', goldRate: '0',
    });
    expect(line.netWeight).toBe('10.500');
    expect(line.impurityWeight).toBe('0.000');
  });
  it('impurity 96 is fully impure: net is 0', () => {
    const line = computeGoldCastLine({
      productId: 'p1', castWeight: '10', wastePerTen: '0.5', impurityFactor: '96', goldRate: '0',
    });
    expect(line.netWeight).toBe('0.000');
    expect(line.impurityWeight).toBe('10.500');
  });
  it('rounds waste, total, net and impurity at 3dp', () => {
    const line = computeGoldCastLine({
      productId: 'p2', castWeight: '7.25', wastePerTen: '1.2', impurityFactor: '8', goldRate: '0',
    });
    expect(line.waste).toBe('0.870');        // 0.725 * 1.2
    expect(line.totWeight).toBe('8.120');
    expect(line.netWeight).toBe('7.443');    // 8.12 * 88 / 96 = 7.44333... -> 7.443
    expect(line.impurityWeight).toBe('0.677');
  });
});

describe('GoldCast posting deltas (no labour, amount delta always 0)', () => {
  it('gold rises by net weights minus gold received; amount delta is 0 even with settlement', () => {
    const l1 = computeGoldCastLine({ productId: 'p1', castWeight: '10', wastePerTen: '0.5', impurityFactor: '4', goldRate: '0' });
    const l2 = computeGoldCastLine({ productId: 'p2', castWeight: '7.25', wastePerTen: '1.2', impurityFactor: '8', goldRate: '0' });
    const deltas = goldCastDeltas([l1, l2], { receiveGold: '5' });
    expect(deltas.dGold).toBe('12.506');     // 10.063 + 7.443 - 5
    expect(deltas.dAmount).toBe('0');
    expect(deltas.stock).toEqual([
      { productId: 'p1', dQty: '0', dWeight: '-10.000' },
      { productId: 'p2', dQty: '0', dWeight: '-7.250' },
    ]);
  });
  it('a document with settlement posts a 0 amount delta', () => {
    const l1 = computeGoldCastLine({ productId: 'p1', castWeight: '10', wastePerTen: '0.5', impurityFactor: '4', goldRate: '26000' });
    const deltas = goldCastDeltas([l1], { receiveGold: '3.923' });
    expect(deltas.dGold).toBe('6.140');      // 10.063 - 3.923
    expect(deltas.dAmount).toBe('0');
  });
});
