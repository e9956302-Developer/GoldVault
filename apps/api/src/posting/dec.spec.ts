import { dAdd, dDiv, dIsNegative, dMul, dNeg, dRound, dSub, GOLD_SCALE, MONEY_SCALE } from './dec';

describe('exact decimal strings (build rule 3)', () => {
  it('adds gold weights exactly (no float dust)', () => {
    expect(dAdd('0.1', '0.2', GOLD_SCALE)).toBe('0.300');
    expect(dAdd('918.500', '-918.500', GOLD_SCALE)).toBe('0.000');
    expect(dAdd('10', '0.005', GOLD_SCALE)).toBe('10.005');
  });
  it('subtracts money exactly', () => {
    expect(dSub('1250369', '1', MONEY_SCALE)).toBe('1250368');
    expect(dSub('0', '500', MONEY_SCALE)).toBe('-500');
  });
  it('multiplies and divides exactly with desktop rounding points', () => {
    expect(dMul('10.5', '92', 4)).toBe('966.0000');
    expect(dDiv('966', '96', 4)).toBe('10.0625');
    expect(dDiv('714.56', '96', 4)).toBe('7.4433');
    expect(dMul('450.5', '7.25', 0)).toBe('3266'); // 3266.125 -> 3266
    expect(dRound('2.5', 0)).toBe('3'); // money half-up (owner rule)
    expect(dRound('3.5', 0)).toBe('4');
  });
  it('negates and detects sign, treating -0 as zero', () => {
    expect(dNeg('6.600', GOLD_SCALE)).toBe('-6.600');
    expect(dIsNegative('-0.001', GOLD_SCALE)).toBe(true);
    expect(dIsNegative('0.000', GOLD_SCALE)).toBe(false);
    expect(dIsNegative('-0.000', GOLD_SCALE)).toBe(false);
  });
  it('rounds half-even when input exceeds the scale (desktop decimal.Round parity)', () => {
    expect(dAdd('1.0005', '0', GOLD_SCALE)).toBe('1.000'); // tie, kept digit even -> stays
    expect(dAdd('1.0015', '0', GOLD_SCALE)).toBe('1.002'); // tie, kept digit odd -> up
    expect(dAdd('1.0004', '0', GOLD_SCALE)).toBe('1.000');
    expect(dAdd('1.0006', '0', GOLD_SCALE)).toBe('1.001');
  });
});
