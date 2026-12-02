import { expectedLoss, excessLoss, jobFigures } from './workshop.formula';

// Hand-computed from spec section 7.
describe('Workshop wastage (spec 7.3)', () => {
  it('per-10g expectation: 0.3 g per 10 g on 100 g issued = 3 g', () => {
    expect(expectedLoss('100', 'per_10g', '0.3')).toBe('3.000');
  });
  it('percent expectation: 2% of 100 g = 2 g', () => {
    expect(expectedLoss('100', 'percent', '2')).toBe('2.000');
  });
  it('excess is actual minus expected, floored at zero', () => {
    expect(excessLoss('5.5', '3')).toBe('2.500');
    expect(excessLoss('2', '3')).toBe('0.000');
  });
  it('job figures: issued - returned - settled + charged gold stays with the karigar', () => {
    expect(jobFigures('100', '65', '0', '0').withKarigar).toBe('35.000');
    expect(jobFigures('100', '65', '35', '2.5').withKarigar).toBe('2.500'); // charged in gold: he still owes 2.5 g
  });
});
