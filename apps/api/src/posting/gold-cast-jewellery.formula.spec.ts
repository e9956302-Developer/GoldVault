import { computeGcjLine, gcjDeltas, gcjNetRound } from './gold-cast-jewellery.formula';

// Hand-computed from GoldcastJewellery.cs and BLL.roundedDecimalUp.
describe('GCJ custom net-weight rounding (roundedDecimalUp)', () => {
  it('truncates to 2dp when the 3rd decimal digit is 0 or 1', () => {
    expect(gcjNetRound('7.4412')).toBe('7.44');
    expect(gcjNetRound('7.4400')).toBe('7.44');
    expect(gcjNetRound('10')).toBe('10.00');
  });
  it('adds 0.01 when the 3rd decimal digit is 2..9 — including the quirk range', () => {
    expect(gcjNetRound('7.4433')).toBe('7.45'); // ordinary rounding would say 7.44
    expect(gcjNetRound('7.4499')).toBe('7.45');
    expect(gcjNetRound('9.1667')).toBe('9.17');
    expect(gcjNetRound('7.4399')).toBe('7.44'); // trunc 7.43 + 0.01
  });
});

describe('GCJ line chain parity', () => {
  it('NetWt = CastWt * (96 - Mul) / Div with the custom rounding; labour per gram', () => {
    const line = computeGcjLine({
      productId: 'p1', castWeight: '8.12', noOfPieces: '2', mulFactor: '8', divFactor: '96', labourPerGram: '600', goldRate: '0',
    });
    expect(line.netWeight).toBe('7.45');   // 8.12*88/96 = 7.44333 -> custom 7.45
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
    expect(deltas.dGold).toBe('14.450');    // 7.45 + 10.00 - 3
    expect(deltas.dAmount).toBe('8872.00'); // 4872 + 5000 - 1000
    expect(deltas.stock).toEqual([
      { productId: 'p1', dQty: '-2', dWeight: '-8.12' },
      { productId: 'p2', dQty: '-1', dWeight: '-10' },
    ]);
  });
});
