import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

export interface GcjLineInput {
  productId: string;
  castWeight: string;
  noOfPieces: string;
  mulFactor: string;  // product Mul_Factor
  divFactor: string;  // product Div_Factor
  labourPerGram: string; // PER GRAM (decision 7 — supersedes the desktop's per-tola labour)
  goldRate: string;
  description?: string;
}

export interface GcjLineComputed extends GcjLineInput {
  netWeight: string;
  labourTotal: string;
}

/**
 * NetWeight rounding — OWNER RULING (1 Dec 2026, spec decision 23): the
 * desktop's custom helper (BLL.roundedDecimalUp) truncated the value to
 * 2 decimal places and then ADDED 0.01 whenever the 3rd decimal digit was
 * greater than 1. The owner directed that the +0.01 bump NOT be carried
 * over: the web truncates the net weight to 2 decimal places, nothing more.
 * (Example: 7.4433 -> 7.44; the desktop produced 7.45.)
 */
export function gcjNetRound(value: string): string {
  const negative = value.startsWith('-');
  const s = negative ? value.slice(1) : value;
  const [intPart, fracRaw = ''] = s.split('.');
  const frac = fracRaw.padEnd(2, '0');
  const result = `${intPart}.${frac.slice(0, 2)}`;
  return negative ? `-${result}` : result;
}

/**
 * PARITY — the desktop GoldcastJewellery line chain (txtCastWt_TextChanged):
 *   NetWt  = CastWt * (96 - Mul_Factor) / Div_Factor, truncated to 2dp (decision 23)
 *   Labour = Round(LabourPerGram * CastWt, 0)   [desktop: per TOLA via /11.664;
 *            decision 7 supersedes — labour is per gram everywhere]
 */
export function computeGcjLine(input: GcjLineInput): GcjLineComputed {
  const netExact = dDiv(dMul(input.castWeight, dSub('96', input.mulFactor, 4), 10), input.divFactor, 10);
  const netWeight = gcjNetRound(netExact);
  const labourTotal = dRound(dMul(input.labourPerGram, input.castWeight, 10), 0);
  return { ...input, netWeight, labourTotal };
}

/**
 * PARITY — the desktop balance trigger (addGoldCastJewelleryCustomerBal) with
 * settlement in the header (decision 12) and conversion removed (decision 21):
 *   dGold = SUM(Net_weight) - Receive_Gold ; dAmount = SUM(Labour) - Receive_Labour
 * Stock per line (addGoldCastJewelleryProductsQty): qty -= no_of_Pieces, weight -= Cast_Weight.
 */
export function gcjDeltas(
  lines: GcjLineComputed[],
  settlement: { receiveGold: string; receiveLabour: string },
): { dGold: string; dAmount: string; stock: { productId: string; dQty: string; dWeight: string }[] } {
  let dGold = '0';
  let dAmount = '0';
  const stock = lines.map((line) => {
    dGold = dAdd(dGold, line.netWeight, 4);
    dAmount = dAdd(dAmount, line.labourTotal, 2);
    return {
      productId: line.productId,
      dQty: `-${line.noOfPieces}`,
      dWeight: `-${line.castWeight}`,
    };
  });
  dGold = dSub(dGold, settlement.receiveGold, 4);
  dAmount = dSub(dAmount, settlement.receiveLabour, 2);
  return { dGold: dRound(dGold, 3), dAmount: dRound(dAmount, 2), stock };
}
