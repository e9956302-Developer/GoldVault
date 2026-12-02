import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

export interface OpLineInput {
  description?: string;
  grossWeight: string;
  purity: string; // out of 96 (karat x 4 or machine reading)
  deductionMode: 'weight' | 'percent';
  deductionValue: string;
  goldRate: string; // per pure gram
}

export interface OpLineComputed extends OpLineInput {
  netWeight: string;
  pureWeight: string;
  amount: string;
}

/**
 * Old Gold Purchase line (spec section 9.1):
 *   NetWeight  = Gross - deduction (by weight, or by percentage of gross)
 *   PureWeight = Round(NetWeight * Purity / 96, 4)
 *   Amount     = Round(PureWeight * GoldRate, 2)
 */
export function computeOpLine(input: OpLineInput): OpLineComputed {
  const deduction = input.deductionMode === 'percent'
    ? dDiv(dMul(input.grossWeight, input.deductionValue, 10), '100', 10)
    : input.deductionValue;
  const netWeight = dRound(dSub(input.grossWeight, deduction, 4), 4);
  const pureWeight = dRound(dDiv(dMul(netWeight, input.purity, 10), '96', 10), 4);
  const amount = dRound(dMul(pureWeight, input.goldRate, 10), 2);
  return { ...input, netWeight, pureWeight, amount };
}

/**
 * Posting (spec section 9.1): the unpaid remainder becomes a cash balance the
 * company owes the seller — with the system's sign convention (positive =
 * party owes the shop) that is dAmount = Paid - Total. Purchased gold enters
 * stock under the scrap product at GROSS weight (one piece per line).
 */
export function opDeltas(
  lines: OpLineComputed[],
  paidAmount: string,
  scrapProductId: string,
): { dAmount: string; totalAmount: string; stock: { productId: string; dQty: string; dWeight: string } } {
  let totalAmount = '0';
  let gross = '0';
  for (const line of lines) {
    totalAmount = dAdd(totalAmount, line.amount, 2);
    gross = dAdd(gross, line.grossWeight, 3);
  }
  return {
    dAmount: dSub(paidAmount, totalAmount, 2),
    totalAmount,
    stock: { productId: scrapProductId, dQty: String(lines.length), dWeight: gross },
  };
}
