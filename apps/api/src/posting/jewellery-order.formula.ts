import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

export interface JoLineInput {
  productId: string;
  itemWeight: string;
  polishRate: string;  // desktop: product Waste value (picker index 2)
  labourRate: string;  // desktop: product "Impurity" value (picker index 3)
  goldRate: string;    // per gram
  noOfPieces: string;
  description?: string;
}

export interface JoLineComputed extends JoLineInput {
  polish: string;
  totalWeight: string;
  labour: string;
  goldPrice: string;
  totalAmount: string;
}

/**
 * PARITY — the desktop JewelleryOrder line chain (txtItemWt_TextChanged),
 * DISTINCT BY DESIGN (decision 8 — never unified with the other modules;
 * note the divisor is 12 here, not the 11.664 tola):
 *   Polish      = Round(ItemWt / 12 * PolishRate, 2)     [roundedDecimal]
 *   TotalWeight = Round(ItemWt + Polish, 2)
 *   Labour      = Round(ItemWt / 12 * LabourRate, 0)     [roundedDecimalamount]
 *   GoldPrice   = Round(TotalWeight * GoldRate, 0)
 *   TotalAmount = GoldPrice + Labour
 * The desktop computes in float; the web computes in exact decimals with the
 * same rounding points (.NET decimal.Round = half-even).
 */
export function computeJoLine(input: JoLineInput): JoLineComputed {
  const perTwelve = dDiv(input.itemWeight, '12', 10);
  const polish = dRound(dMul(perTwelve, input.polishRate, 10), 2);
  const totalWeight = dRound(dAdd(input.itemWeight, polish, 4), 2);
  const labour = dDiv(dMul(input.itemWeight, input.labourRate, 10), '12', 0); // exact chain, nearest rupee .5 up
  const goldPrice = dRound(dMul(totalWeight, input.goldRate, 10), 0);
  const totalAmount = dAdd(goldPrice, labour, 0);
  return { ...input, polish, totalWeight, labour, goldPrice, totalAmount };
}

export interface JoHeadTotals {
  totalBill: string;
  discountAmount: string;
  payableAmount: string;
  remainingAmount: string;
}

/** PARITY — the desktop head math (JewelleryOrder save path):
 *   Discount = Round(DiscountPercent / 100 * TotalBill, 0)
 *   Payable  = Round(TotalBill + OtherAmount - Discount, 0)
 *   Remaining = Payable - ReceiveAmount                                        */
export function joHeadTotals(
  lines: JoLineComputed[],
  args: { otherAmount: string; discountPercent: string; receiveAmount: string },
): JoHeadTotals {
  let totalBill = '0';
  for (const line of lines) totalBill = dAdd(totalBill, line.totalAmount, 0);
  // Desktop rounds discount and payable to whole rupees; the web keeps those
  // values but renders all head money canonically at 2dp like every other module.
  const discountAmount = dAdd(dRound(dDiv(dMul(totalBill, args.discountPercent, 10), '100', 10), 0), '0', 0);
  const payableAmount = dAdd(dRound(dSub(dAdd(totalBill, args.otherAmount, 0), discountAmount, 0), 0), '0', 0);
  const remainingAmount = dSub(payableAmount, args.receiveAmount, 0);
  return { totalBill, discountAmount, payableAmount, remainingAmount };
}

/**
 * PARITY — posting (addJewelleryOrderHeadCustomerBalance +
 * addJewelleryOrderProductsQty): the amount balance rises ONCE by the head's
 * remaining amount; stock leaves per line (pieces + item weight). No gold
 * balance effect and NO document link to Jewellery Receive — settlement
 * between Order and Receive happens only through the balances, as designed.
 */
export function joDeltas(lines: JoLineComputed[], head: JoHeadTotals) {
  return {
    dGold: '0',
    dAmount: head.remainingAmount,
    stock: lines.map((line) => ({
      productId: line.productId,
      dQty: `-${line.noOfPieces}`,
      dWeight: `-${line.itemWeight}`,
    })),
  };
}
