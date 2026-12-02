import { computePayLine } from './payroll.formula';

// Hand-computed from spec section 6.5.
describe('Monthly Payroll line (spec 6.5)', () => {
  it('monthly-salaried: full salary minus unpaid-absence deduction, plus bonus, minus manual advance deduction', () => {
    const line = computePayLine({
      payMethod: 'monthly', monthlySalary: '60000', daysInMonth: 30,
      payableDays: '28', unpaidUnits: '2', bonusTotal: '5000',
      advanceDeduction: '10000', otherDeductionsTotal: '0',
    });
    expect(line.grossPay).toBe('56000.00'); // 60000 - 60000*2/30
    expect(line.netPay).toBe('51000.00');   // 56000 + 5000 - 10000
  });
  it('daily-rated: salary pro-rated on payable days', () => {
    const line = computePayLine({
      payMethod: 'daily', monthlySalary: '60000', daysInMonth: 30,
      payableDays: '15', unpaidUnits: '15', bonusTotal: '0',
      advanceDeduction: '0', otherDeductionsTotal: '0',
    });
    expect(line.grossPay).toBe('30000.00');
    expect(line.netPay).toBe('30000.00');
  });
  it('a half day deducts half a day for monthly staff', () => {
    const line = computePayLine({
      payMethod: 'monthly', monthlySalary: '60000', daysInMonth: 30,
      payableDays: '29.5', unpaidUnits: '0.5', bonusTotal: '0',
      advanceDeduction: '0', otherDeductionsTotal: '0',
    });
    expect(line.grossPay).toBe('59000.00'); // 60000 - 60000*0.5/30
  });
});
