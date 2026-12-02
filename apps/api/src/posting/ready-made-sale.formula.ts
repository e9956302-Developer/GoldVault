import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

export interface SaleLineInput {
  stockItemId: string;
  tagNo: string;
  netWeight: string;
  purity: string; // out of 96
  goldRate: string; // per pure gram, current rate
  labour: string;
  stoneCharges: string;
  discount: string;
}

export interface SaleLineComputed extends SaleLineInput {
  pureWeight: string;
  goldValue: string;
  lineTotal: string;
}

/**
 * Ready-made Sale line (spec section 9.2):
 *   PureWeight = Round(Net * Purity / 96, 4)
 *   GoldValue  = Round(PureWeight * Rate, 2)
 *   SalePrice  = GoldValue + Labour + Stones - Discount
 */
export function computeSaleLine(input: SaleLineInput): SaleLineComputed {
  const pureWeight = dRound(dDiv(dMul(input.netWeight, input.purity, 10), '96', 10), 4);
  const goldValue = dRound(dMul(pureWeight, input.goldRate, 10), 2);
  const lineTotal = dSub(dAdd(dAdd(goldValue, input.labour, 2), input.stoneCharges, 2), input.discount, 2);
  return { ...input, pureWeight, goldValue, lineTotal };
}

/** Posting (spec 9.2): any shortfall becomes a cash receivable on the
 *  customer's balance: dAmount = Total - Received. */
export function saleTotals(lines: SaleLineComputed[], receivedAmount: string) {
  let total = '0';
  let discountTotal = '0';
  for (const line of lines) {
    total = dAdd(total, line.lineTotal, 2);
    discountTotal = dAdd(discountTotal, line.discount, 2);
  }
  return { totalAmount: total, discountTotal, dAmount: dSub(total, receivedAmount, 2) };
}
