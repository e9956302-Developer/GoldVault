import { dAdd, dDiv, dMul, dNeg, dRound, dSub } from './dec';

export interface GoldCastLineInput {
  productId: string;
  castWeight: string;
  wastePerTen: string;   // product Waste (per 10 g), editable on the form
  purityFactor: string;  // product "Impurity" value, used by the desktop AS the purity multiplier out of 96
  goldRate: string;
}

export interface GoldCastLineComputed extends GoldCastLineInput {
  waste: string;
  totWeight: string;
  impurityWeight: string;
  netWeight: string;
}

/**
 * Gold Cast line chain (the desktop GoldCast.cs txtCastWt_TextChanged chain,
 * minus labour):
 *   Waste    = Round(CastWt / 10 * WastePerTen, 4)
 *   TotWt    = Round(CastWt + Waste, 4)
 *   NetWt    = Round(TotWt / 96 * Purity, 4)
 *   Impurity = Round(TotWt - NetWt(unrounded chain value), 4)  [desktop: TotWt - TotWt/96*Purity]
 * All rounding is .NET decimal.Round = half-even (dec.ts).
 *
 * OWNER DECISION (4 Dec 2026, deliberate deviation from the desktop parity
 * chain): Gold Cast charges NO labour. The desktop charged labour per gram
 * (Labour = Round(LabourPerGram * CastWt, 0)) and its balance trigger moved
 * the party's amount balance by labour minus labour received; GoldVault Gold
 * Cast does neither — a Gold Cast document moves the party's GOLD balance
 * only, and its posted amount delta is always 0. Recorded in the
 * specification decisions log (decision 25) and CORE_ENGINE_NOTES.
 * products.per_gram_lab is untouched — Gold Cast Jewellery still uses it.
 */
export function computeGoldCastLine(input: GoldCastLineInput): GoldCastLineComputed {
  const waste = dRound(dMul(dDiv(input.castWeight, '10', 10), input.wastePerTen, 10), 4);
  const totWeight = dRound(dAdd(input.castWeight, waste, 10), 4);
  const netExact = dDiv(dMul(totWeight, input.purityFactor, 10), '96', 10);
  const netWeight = dRound(netExact, 4);
  const impurityWeight = dRound(dSub(totWeight, netExact, 10), 4);
  return { ...input, waste, totWeight, impurityWeight, netWeight };
}

/**
 * Posting deltas under the new rule (owner decision, 4 Dec 2026):
 *   per line:  dGold += Net_weight
 *   header:    dGold -= Receive_Gold (the TOTAL credited gold, physical +
 *              cash-converted combined)
 *   dAmount is ALWAYS 0 — Gold Cast never moves the party's amount balance.
 * Stock per line: weight -= Cast_Weight (quantity untouched).
 * Documents posted before this change keep their stored posted deltas;
 * their Returns invert those stored values exactly (labour-era amount
 * deltas included) — see goldcast.service returnDocument.
 */
export function goldCastDeltas(
  lines: GoldCastLineComputed[],
  settlement: { receiveGold: string },
): { dGold: string; dAmount: string; stock: { productId: string; dQty: string; dWeight: string }[] } {
  let dGold = '0';
  const stock = lines.map((line) => {
    dGold = dAdd(dGold, line.netWeight, 4);
    return { productId: line.productId, dQty: '0', dWeight: dNeg(line.castWeight, 3) };
  });
  dGold = dSub(dGold, settlement.receiveGold, 4);
  // Balances are stored at gold scale 3 / money scale 2.
  return { dGold: dRound(dGold, 3), dAmount: '0.00', stock };
}
