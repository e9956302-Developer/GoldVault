import { dAdd, dDiv, dMul, dNeg, dRound, dRoundHalfUp, dSub } from './dec';

export interface GoldCastLineInput {
  productId: string;
  castWeight: string;
  wastePerTen: string;   // product Waste (per 10 g), editable on the form
  impurityFactor: string;  // true impurity out of 96 (owner, 16 Dec 2026): 0 = pure, 96 = fully impure
  goldRate: string;
}

export interface GoldCastLineComputed extends GoldCastLineInput {
  waste: string;
  totWeight: string;
  impurityWeight: string;
  netWeight: string;
}

/**
 * Gold Cast line chain (owner ruling, 16 Dec 2026 — supersedes the desktop
 * purity-multiplier chain; minus labour as before):
 *   Waste    = Round(CastWt / 10 * WastePerTen, 3)
 *   TotWt    = Round(CastWt + Waste, 3)
 *   NetWt    = Round(TotWt * (96 - ImpurityFactor) / 96, 3)
 *   Impurity = TotWt - NetWt  (exact at 3dp, so Net + Impurity = TotWt)
 * ImpurityFactor is the product's true impurity out of 96 (integer 0..96);
 * migration 0069 converted stored product values from the old
 * purity-out-of-96 meaning (new = 96 - old). Historical gold_cast_lines
 * keep their stored purity_factor/net_weight untouched.
 * Rounding is half-UP at 3dp (owner worked example: 10.0625 -> 10.063),
 * weights at the 3dp numeric rule.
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
  const waste = dRoundHalfUp(dMul(dDiv(input.castWeight, '10', 10), input.wastePerTen, 10), 3);
  const totWeight = dRoundHalfUp(dAdd(input.castWeight, waste, 10), 3);
  const netExact = dDiv(dMul(totWeight, dSub('96', input.impurityFactor, 10), 10), '96', 10);
  const netWeight = dRoundHalfUp(netExact, 3);
  const impurityWeight = dRound(dSub(totWeight, netWeight, 10), 3);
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
    dGold = dAdd(dGold, line.netWeight, 3);
    return { productId: line.productId, dQty: '0', dWeight: dNeg(line.castWeight, 3) };
  });
  dGold = dSub(dGold, settlement.receiveGold, 3);
  // Balances are stored at gold scale 3 / money scale 2.
  return { dGold: dRound(dGold, 3), dAmount: '0', stock };
}
