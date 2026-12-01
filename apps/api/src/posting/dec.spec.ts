import { dAdd, dIsNegative, dNeg, dSub, GOLD_SCALE, MONEY_SCALE } from './dec';

describe('exact decimal strings (build rule 3)', () => {
  it('adds gold weights exactly (no float dust)', () => {
    expect(dAdd('0.1', '0.2', GOLD_SCALE)).toBe('0.300');
    expect(dAdd('918.500', '-918.500', GOLD_SCALE)).toBe('0.000');
    expect(dAdd('10', '0.005', GOLD_SCALE)).toBe('10.005');
  });
  it('subtracts money exactly', () => {
    expect(dSub('1250369', '0.01', MONEY_SCALE)).toBe('1250368.99');
    expect(dSub('0', '500', MONEY_SCALE)).toBe('-500.00');
  });
  it('negates and detects sign, treating -0 as zero', () => {
    expect(dNeg('6.600', GOLD_SCALE)).toBe('-6.600');
    expect(dIsNegative('-0.001', GOLD_SCALE)).toBe(true);
    expect(dIsNegative('0.000', GOLD_SCALE)).toBe(false);
    expect(dIsNegative('-0.000', GOLD_SCALE)).toBe(false);
  });
  it('rounds half-up when input exceeds the scale', () => {
    expect(dAdd('1.0005', '0', GOLD_SCALE)).toBe('1.001');
    expect(dAdd('1.0004', '0', GOLD_SCALE)).toBe('1.000');
  });
});
