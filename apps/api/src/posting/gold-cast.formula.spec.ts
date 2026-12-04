import { computeGoldCastLine, goldCastDeltas } from './gold-cast.formula';

// Line chain from GoldCast.cs (txtCastWt_TextChanged); posting deltas under
// the owner decision of 4 Dec 2026: Gold Cast charges no labour and never
// moves the party's amount balance (deliberate deviation from the desktop
// addCustomerBal trigger, which added labour to the amount balance).
describe('GoldCast line chain', () => {
  it('computes waste, total, net and impurity for a clean case', () => {
    const line = computeGoldCastLine({
      productId: 'p1', castWeight: '10', wastePerTen: '0.5', purityFactor: '92', goldRate: '0',
    });
    expect(line.waste).toBe('0.5000');       // 10/10 * 0.5
    expect(line.totWeight).toBe('10.5000');
    expect(line.netWeight).toBe('10.0625');  // 10.5 * 92 / 96
    expect(line.impurityWeight).toBe('0.4375');
  });
  it('rounds at the desktop points (4dp weights)', () => {
    const line = computeGoldCastLine({
      productId: 'p2', castWeight: '7.25', wastePerTen: '1.2', purityFactor: '88', goldRate: '0',
    });
    expect(line.waste).toBe('0.8700');       // 0.725 * 1.2
    expect(line.totWeight).toBe('8.1200');
    expect(line.netWeight).toBe('7.4433');   // 8.12 * 88 / 96 = 7.44333...
    expect(line.impurityWeight).toBe('0.6767');
  });
});

describe('GoldCast posting deltas (no labour, amount delta always 0)', () => {
  it('gold rises by net weights minus gold received; amount delta is 0 even with settlement', () => {
    const l1 = computeGoldCastLine({ productId: 'p1', castWeight: '10', wastePerTen: '0.5', purityFactor: '92', goldRate: '0' });
    const l2 = computeGoldCastLine({ productId: 'p2', castWeight: '7.25', wastePerTen: '1.2', purityFactor: '88', goldRate: '0' });
    const deltas = goldCastDeltas([l1, l2], { receiveGold: '5' });
    expect(deltas.dGold).toBe('12.506');     // 10.0625 + 7.4433 - 5 = 12.5058 -> 12.506
    expect(deltas.dAmount).toBe('0.00');
    expect(deltas.stock).toEqual([
      { productId: 'p1', dQty: '0', dWeight: '-10.000' },
      { productId: 'p2', dQty: '0', dWeight: '-7.250' },
    ]);
  });
  it('a document with settlement posts a 0 amount delta', () => {
    const l1 = computeGoldCastLine({ productId: 'p1', castWeight: '10', wastePerTen: '0.5', purityFactor: '92', goldRate: '26000' });
    const deltas = goldCastDeltas([l1], { receiveGold: '3.923' });
    expect(deltas.dGold).toBe('6.140');      // 10.0625 - 3.923 = 6.1395 -> 6.140 (half-even at scale 3... 6.1395 -> 6.140)
    expect(deltas.dAmount).toBe('0.00');
  });
});
