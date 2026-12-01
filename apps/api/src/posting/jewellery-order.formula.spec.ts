import { computeJoLine, joDeltas, joHeadTotals } from './jewellery-order.formula';

// Hand-computed from JewelleryOrder.cs (txtItemWt_TextChanged + save path).
describe('Jewellery Order line chain (distinct by design, decision 8)', () => {
  it('polish and labour use the /12 chain; prices round to whole rupees', () => {
    const line = computeJoLine({
      productId: 'p1', itemWeight: '10', polishRate: '6', labourRate: '3', goldRate: '20000', noOfPieces: '1',
    });
    expect(line.polish).toBe('5.00');        // 10/12 * 6
    expect(line.totalWeight).toBe('15.00');
    expect(line.labour).toBe('2');           // 10/12 * 3 = 2.5 -> half-even 2
    expect(line.goldPrice).toBe('300000');   // 15 * 20000
    expect(line.totalAmount).toBe('300002');
  });
  it('second line with fractional results', () => {
    const line = computeJoLine({
      productId: 'p2', itemWeight: '5.5', polishRate: '4', labourRate: '8', goldRate: '20000', noOfPieces: '2',
    });
    expect(line.polish).toBe('1.83');        // 5.5/12 * 4 = 1.8333 -> 1.83
    expect(line.totalWeight).toBe('7.33');
    expect(line.labour).toBe('4');           // 5.5/12 * 8 = 3.6667 -> 4
    expect(line.goldPrice).toBe('146600');
    expect(line.totalAmount).toBe('146604');
  });
});

describe('Jewellery Order head + posting parity', () => {
  it('discount, payable, remaining; amount delta = remaining; stock out per line', () => {
    const l1 = computeJoLine({ productId: 'p1', itemWeight: '10', polishRate: '6', labourRate: '3', goldRate: '20000', noOfPieces: '1' });
    const l2 = computeJoLine({ productId: 'p2', itemWeight: '5.5', polishRate: '4', labourRate: '8', goldRate: '20000', noOfPieces: '2' });
    const head = joHeadTotals([l1, l2], { otherAmount: '1000', discountPercent: '10', receiveAmount: '400000' });
    expect(head.totalBill).toBe('446606.00');
    expect(head.discountAmount).toBe('44661.00');  // 10% of 446606 = 44660.6 -> 44661
    expect(head.payableAmount).toBe('402945.00');  // 446606 + 1000 - 44661
    expect(head.remainingAmount).toBe('2945.00');  // 402945 - 400000
    const deltas = joDeltas([l1, l2], head);
    expect(deltas.dAmount).toBe('2945.00');
    expect(deltas.dGold).toBe('0');
    expect(deltas.stock).toEqual([
      { productId: 'p1', dQty: '-1', dWeight: '-10' },
      { productId: 'p2', dQty: '-2', dWeight: '-5.5' },
    ]);
  });
});
