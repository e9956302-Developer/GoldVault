import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

export interface PayLineInput {
  payMethod: 'monthly' | 'daily';
  monthlySalary: string;
  daysInMonth: number;
  payableDays: string;
  unpaidUnits: string; // absent + unpaid leave + 0.5 per half day
  bonusTotal: string;
  advanceDeduction: string;
  otherDeductionsTotal: string;
}

export interface PayLineComputed extends PayLineInput {
  grossPay: string;
  netPay: string;
}

/**
 * Monthly payroll line (spec 6.5 step 2-3):
 *   monthly-salaried: Gross = Salary - Round(Salary * UnpaidUnits / DaysInMonth, 2)
 *   daily-rated:      Gross = Round(Salary * PayableDays / DaysInMonth, 2)
 *   Net = Gross + Bonuses(with salary) - AdvanceDeduction(manual) - OtherDeductions
 */
export function computePayLine(input: PayLineInput): PayLineComputed {
  const days = String(input.daysInMonth);
  const grossPay = input.payMethod === 'daily'
    ? dRound(dDiv(dMul(input.monthlySalary, input.payableDays, 10), days, 10), 2)
    : dSub(input.monthlySalary, dRound(dDiv(dMul(input.monthlySalary, input.unpaidUnits, 10), days, 10), 2), 2);
  const netPay = dSub(
    dAdd(grossPay, input.bonusTotal, 2),
    dAdd(input.advanceDeduction, input.otherDeductionsTotal, 2),
    2,
  );
  return { ...input, grossPay, netPay };
}
