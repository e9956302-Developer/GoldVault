import { cvComplete, cvDeltas } from './utilities.formula';

// Hand-computed from GoldConversion.cs and the updateConversian procedure.
describe('Gold Conversion parity', () => {
  it('completes the amount from gold x rate', () => {
    expect(cvComplete({ convGold: '2.5', goldRate: '20500' })).toEqual({ convGold: '2.5', convAmount: '51250.00' });
  });
  it('completes the gold from amount / rate', () => {
    expect(cvComplete({ convAmount: '51250', goldRate: '20500' })).toEqual({ convGold: '2.500', convAmount: '51250' });
  });
  it("direction 'G': gold down, amount up; 'A': the inverse", () => {
    expect(cvDeltas('G', '2.5', '51250.00')).toEqual({ dGold: '-2.500', dAmount: '51250.00' });
    expect(cvDeltas('A', '2.5', '51250.00')).toEqual({ dGold: '2.5', dAmount: '-51250.00' });
  });
});

import { scMovements } from './utilities.formula';

describe('Stock Conversion movements (decision 24 — one <-> many)', () => {
  it('one product into many (1 -> N)', () => {
    const moves = scMovements(
      [{ productId: 'bar', qty: '1', weight: '100' }],
      [
        { productId: 'ring', qty: '3', weight: '45' },
        { productId: 'chain', qty: '2', weight: '50' },
      ],
    );
    expect(moves).toEqual([
      { productId: 'bar', dQty: '-1.000', dWeight: '-100.000' },
      { productId: 'ring', dQty: '3.000', dWeight: '45.000' },
      { productId: 'chain', dQty: '2.000', dWeight: '50.000' },
    ]);
  });
  it('many products into one (N -> 1)', () => {
    const moves = scMovements(
      [
        { productId: 'scrapA', qty: '2', weight: '30' },
        { productId: 'scrapB', qty: '1', weight: '25' },
      ],
      [{ productId: 'bar', qty: '1', weight: '54' }],
    );
    expect(moves).toEqual([
      { productId: 'scrapA', dQty: '-2.000', dWeight: '-30.000' },
      { productId: 'scrapB', dQty: '-1.000', dWeight: '-25.000' },
      { productId: 'bar', dQty: '1.000', dWeight: '54.000' },
    ]);
  });
  it('a product on both sides nets into one movement', () => {
    const moves = scMovements(
      [{ productId: 'p', qty: '5', weight: '50' }],
      [
        { productId: 'p', qty: '2', weight: '20' },
        { productId: 'q', qty: '3', weight: '28' },
      ],
    );
    expect(moves).toEqual([
      { productId: 'p', dQty: '-3.000', dWeight: '-30.000' },
      { productId: 'q', dQty: '3.000', dWeight: '28.000' },
    ]);
  });
});
