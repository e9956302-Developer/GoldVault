import { repairDeltas } from './repair.formula';

// Hand-computed from spec section 9.7.
describe('Repair Jobs (spec 9.7)', () => {
  it('unpaid charges become a customer receivable; weight difference is delivery minus intake', () => {
    const d = repairDeltas('3500', '2000', '12.500', '12.450');
    expect(d.dAmount).toBe('1500.00');
    expect(d.weightDifference).toBe('-0.050');
  });
  it('fully paid delivery has no balance effect', () => {
    expect(repairDeltas('3500', '3500', '10', '10').dAmount).toBe('0.00');
  });
});
