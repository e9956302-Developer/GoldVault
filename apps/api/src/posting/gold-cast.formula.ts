import { dAdd, dDiv, dMul, dNeg, dRound, dSub } from './dec';

export interface GoldCastLineInput {
  productId: string;
  castWeight: string;
  wastePerTen: string;   // product Waste (per 10 g), editable on the form
  purityFactor: string;  // product "Impurity" value, used by the desktop AS the purity multiplier out of 96
  labourPerGram: string; // product per_gram_lab
  goldRate: string;
  description?: string;
}

export interface GoldCastLineComputed extends GoldCastLineInput {
  waste: string;
  totWeight: string;
  impurityWeight: string;
  netWeight: string;
  labourTotal: string;
}

/**
 * PARITY — the desktop GoldCast line chain (GoldCast.cs txtCastWt_TextChanged,
 * the calculation that fills the saved fields):
 *   Waste    = Round(CastWt / 10 * WastePerTen, 4)
 *   TotWt    = Round(CastWt + Waste, 4)
 *   NetWt    = Round(TotWt / 96 * Purity, 4)
 *   Impurity = Round(TotWt - NetWt(unrounded chain value), 4)  [desktop: TotWt - TotWt/96*Purity]
 *   Labour   = Round(LabourPerGram * CastWt, 0)                [per gram, decision 7]
 * All rounding is .NET decimal.Round = half-even (dec.ts).
 */
export function computeGoldCastLine(input: GoldCastLineInput): GoldCastLineComputed {
  const waste = dRound(dMul(dDiv(input.castWeight, '10', 10), input.wastePerTen, 10), 4);
  const totWeight = dRound(dAdd(input.castWeight, waste, 10), 4);
  const netExact = dDiv(dMul(totWeight, input.purityFactor, 10), '96', 10);
  const netWeight = dRound(netExact, 4);
  const impurityWeight = dRound(dSub(totWeight, netExact, 10), 4);
  const labourTotal = dRound(dMul(input.labourPerGram, input.castWeight, 10), 0);
  return { ...input, waste, totWeight, impurityWeight, netWeight, labourTotal };
}

/**
 * PARITY — the desktop balance trigger (addCustomerBal on tbl_GoldCastDetail1),
 * with settlement read ONCE from the header (decision 12) and the per-line
 * conversion REMOVED (decision 21):
 *   per line:  dGold += Net_weight ; dAmount += labour
 *   header:    dGold -= Receive_Gold ; dAmount -= Receive_Labour
 * (Desktop's Recieve_Amount never entered the trigger's UPDATE — it is kept
 * as a recorded/printed settlement field only, exactly as the desktop behaves.)
 * Stock per line: weight -= Cast_Weight (quantity untouched).
 */
export function goldCastDeltas(
  lines: GoldCastLineComputed[],
  settlement: { receiveGold: string; receiveLabour: string },
): { dGold: string; dAmount: string; stock: { productId: string; dQty: string; dWeight: string }[] } {
  let dGold = '0';
  let dAmount = '0';
  const stock = lines.map((line) => {
    dGold = dAdd(dGold, line.netWeight, 4);
    dAmount = dAdd(dAmount, line.labourTotal, 2);
    return { productId: line.productId, dQty: '0', dWeight: dNeg(line.castWeight, 3) };
  });
  dGold = dSub(dGold, settlement.receiveGold, 4);
  dAmount = dSub(dAmount, settlement.receiveLabour, 2);
  // Balances are stored at gold scale 3 / money scale 2.
  return { dGold: dRound(dGold, 3), dAmount: dRound(dAmount, 2), stock };
}
