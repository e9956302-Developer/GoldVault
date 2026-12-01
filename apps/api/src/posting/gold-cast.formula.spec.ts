import { computeGoldCastLine, goldCastDeltas } from './gold-cast.formula';

// Hand-computed from GoldCast.cs (txtCastWt_TextChanged) and the
// addCustomerBal trigger text.
describe('GoldCast line chain parity', () => {
  it('computes waste, total, net and impurity for a clean case', () => {
    const line = computeGoldCastLine({
      productId: 'p1', castWeight: '10', wastePerTen: '0.5', purityFactor: '92', labourPerGram: '500', goldRate: '0',
    });
    expect(line.waste).toBe('0.5000');       // 10/10 * 0.5
    expect(line.totWeight).toBe('10.5000');
    expect(line.netWeight).toBe('10.0625');  // 10.5 * 92 / 96
    expect(line.impurityWeight).toBe('0.4375');
    expect(line.labourTotal).toBe('5000');   // 500/g * 10 g
  });
  it('rounds at the desktop points (4dp weights, whole-rupee labour)', () => {
    const line = computeGoldCastLine({
      productId: 'p2', castWeight: '7.25', wastePerTen: '1.2', purityFactor: '88', labourPerGram: '450.5', goldRate: '0',
    });
    expect(line.waste).toBe('0.8700');       // 0.725 * 1.2
    expect(line.totWeight).toBe('8.1200');
    expect(line.netWeight).toBe('7.4433');   // 8.12 * 88 / 96 = 7.44333...
    expect(line.impurityWeight).toBe('0.6767');
    expect(line.labourTotal).toBe('3266');   // 450.5 * 7.25 = 3266.125 -> 3266
  });
});

describe('GoldCast posting deltas parity (addCustomerBal)', () => {
  it('gold rises by net weights minus gold received; amount rises by labour minus labour received', () => {
    const l1 = computeGoldCastLine({ productId: 'p1', castWeight: '10', wastePerTen: '0.5', purityFactor: '92', labourPerGram: '500', goldRate: '0' });
    const l2 = computeGoldCastLine({ productId: 'p2', castWeight: '7.25', wastePerTen: '1.2', purityFactor: '88', labourPerGram: '450.5', goldRate: '0' });
    const deltas = goldCastDeltas([l1, l2], { receiveGold: '5', receiveLabour: '2000' });
    expect(deltas.dGold).toBe('12.506');     // 10.0625 + 7.4433 - 5 = 12.5058 -> 12.506
    expect(deltas.dAmount).toBe('6266.00');  // 5000 + 3266 - 2000
    expect(deltas.stock).toEqual([
      { productId: 'p1', dQty: '0', dWeight: '-10.000' },
      { productId: 'p2', dQty: '0', dWeight: '-7.250' },
    ]);
  });
});
