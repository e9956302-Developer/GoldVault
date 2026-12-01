import { computeGcjLine, gcjDeltas, gcjNetRound } from './gold-cast-jewellery.formula';

// Hand-computed from GoldcastJewellery.cs and BLL.roundedDecimalUp.
describe('GCJ net-weight rounding (decision 23 — truncate to 2dp, no +0.01 bump)', () => {
  it('truncates to 2 decimal places in all cases', () => {
    expect(gcjNetRound('7.4412')).toBe('7.44');
    expect(gcjNetRound('7.4433')).toBe('7.44'); // desktop's bump made this 7.45 — removed by owner ruling
    expect(gcjNetRound('7.4499')).toBe('7.44'); // truncation, not standard rounding
    expect(gcjNetRound('9.1667')).toBe('9.16');
    expect(gcjNetRound('7.4399')).toBe('7.43');
    expect(gcjNetRound('10')).toBe('10.00');
  });
});

describe('GCJ line chain parity', () => {
  it('NetWt = CastWt * (96 - Mul) / Div with the custom rounding; labour per gram', () => {
    const line = computeGcjLine({
      productId: 'p1', castWeight: '8.12', noOfPieces: '2', mulFactor: '8', divFactor: '96', labourPerGram: '600', goldRate: '0',
    });
    expect(line.netWeight).toBe('7.44');   // 8.12*88/96 = 7.44333 -> truncated 7.44 (decision 23)
    expect(line.labourTotal).toBe('4872'); // 600/g * 8.12 g
  });
  it('clean factors give exact weights', () => {
    const line = computeGcjLine({
      productId: 'p2', castWeight: '10', noOfPieces: '1', mulFactor: '4', divFactor: '92', labourPerGram: '500', goldRate: '0',
    });
    expect(line.netWeight).toBe('10.00'); // 10*92/92
    expect(line.labourTotal).toBe('5000');
  });
});

describe('GCJ posting deltas parity', () => {
  it('gold = sum(net) - received; amount = sum(labour) - labour received; stock qty+weight out', () => {
    const l1 = computeGcjLine({ productId: 'p1', castWeight: '8.12', noOfPieces: '2', mulFactor: '8', divFactor: '96', labourPerGram: '600', goldRate: '0' });
    const l2 = computeGcjLine({ productId: 'p2', castWeight: '10', noOfPieces: '1', mulFactor: '4', divFactor: '92', labourPerGram: '500', goldRate: '0' });
    const deltas = gcjDeltas([l1, l2], { receiveGold: '3', receiveLabour: '1000' });
    expect(deltas.dGold).toBe('14.440');    // 7.44 + 10.00 - 3
    expect(deltas.dAmount).toBe('8872.00'); // 4872 + 5000 - 1000
    expect(deltas.stock).toEqual([
      { productId: 'p1', dQty: '-2', dWeight: '-8.12' },
      { productId: 'p2', dQty: '-1', dWeight: '-10' },
    ]);
  });
});
