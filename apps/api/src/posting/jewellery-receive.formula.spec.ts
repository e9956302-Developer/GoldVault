import { computeJrLine, jrDeltas } from './jewellery-receive.formula';

// Hand-computed from JewelleryReceived.cs (txtCastWt_TextChanged) and the
// addJewelleryReceiveDetail triggers.
describe('Jewellery Receive line chain', () => {
  it('net weight includes the labour converted to gold at the gold rate', () => {
    const line = computeJrLine({
      productId: 'p1', castWeight: '10', noOfPieces: '1', mulFactor: '4', divFactor: '92',
      labourAmount: '5000', goldRate: '20000',
    });
    // base = 10 * 92 / 92 = 10; labour-in-gold = 10/11.664 * 5000 / 20000 = 0.21433...
    expect(line.netWeight).toBe('10.2143');
  });
  it('zero labour gives the plain factor result', () => {
    const line = computeJrLine({
      productId: 'p2', castWeight: '8.12', noOfPieces: '3', mulFactor: '8', divFactor: '96',
      labourAmount: '0', goldRate: '20000',
    });
    expect(line.netWeight).toBe('7.4433'); // no roundedDecimalUp on this screen
  });
});

describe('Jewellery Receive posting parity', () => {
  it('gold falls by net, rises by paid gold; amount falls by paid labour only; stock in', () => {
    const l1 = computeJrLine({ productId: 'p1', castWeight: '10', noOfPieces: '1', mulFactor: '4', divFactor: '92', labourAmount: '5000', goldRate: '20000' });
    const deltas = jrDeltas([l1], { paidGold: '2', paidLabour: '1500' });
    expect(deltas.dGold).toBe('-8.214');    // -10.2143 + 2 = -8.2143 -> -8.214
    expect(deltas.dAmount).toBe('-1500.00');
    expect(deltas.stock).toEqual([{ productId: 'p1', dQty: '1', dWeight: '10' }]);
  });
});
