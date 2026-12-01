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
