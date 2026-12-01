import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

export interface JrLineInput {
  productId: string;
  castWeight: string;
  noOfPieces: string;
  mulFactor: string;
  divFactor: string;
  labourAmount: string; // typed labour amount for the line (desktop txtLabour)
  goldRate: string;
  description?: string;
}

export interface JrLineComputed extends JrLineInput {
  netWeight: string;
}

/**
 * PARITY — the desktop JewelleryReceived line chain (txtCastWt_TextChanged):
 *   NetWt = CastWt * (96 - Mul) / Div  +  CastWt / 11.664 * Labour / GoldRate
 * The second term converts the line's labour amount into GOLD at the gold
 * rate and adds it to the net weight (labour charged in gold). The desktop
 * stores the result unrounded (its 3dp rounding call is commented out); the
 * web stores 4dp half-even and posts balances at 3dp.
 * NOTE: unlike GCJ there is NO roundedDecimalUp here.
 */
export function computeJrLine(input: JrLineInput): JrLineComputed {
  const base = dDiv(dMul(input.castWeight, dSub('96', input.mulFactor, 4), 10), input.divFactor, 10);
  const labourInGold = dDiv(dMul(dDiv(input.castWeight, '11.664', 10), input.labourAmount, 10), input.goldRate, 10);
  const netWeight = dRound(dAdd(base, labourInGold, 10), 4);
  return { ...input, netWeight };
}

/**
 * PARITY — posting (addJewelleryReceiveDetailCustomerBal +
 * addJewelleryReceiveDetailProductsQty), settlement in the header
 * (decision 12), conversion removed (decision 21):
 *   dGold   = -SUM(Net_weight) + Paid_Gold
 *   dAmount = -Paid_Labour          [desktop's Paid_Amount and Labour never post]
 * Stock per line: qty += no_of_Pieces, weight += Cast_Weight (items come IN).
 * The head's saleReturn flag has NO posting effect (Phase 0 forensics: the
 * three JR triggers contain zero references to it).
 */
export function jrDeltas(
  lines: JrLineComputed[],
  settlement: { paidGold: string; paidLabour: string },
): { dGold: string; dAmount: string; stock: { productId: string; dQty: string; dWeight: string }[] } {
  let net = '0';
  const stock = lines.map((line) => {
    net = dAdd(net, line.netWeight, 4);
    return { productId: line.productId, dQty: line.noOfPieces, dWeight: line.castWeight };
  });
  const dGold = dRound(dAdd(`-${net}`, settlement.paidGold, 4), 3);
  const dAmount = dRound(`-${settlement.paidLabour}`, 2);
  return { dGold, dAmount, stock };
}
