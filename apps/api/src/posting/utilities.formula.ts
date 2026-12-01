import { dDiv, dMul, dNeg, dRound } from './dec';

/**
 * Gold Conversion (spec section 5) — PARITY with updateConversian and the
 * GoldConversion form:
 *   the form computes amount = gold * rate, or gold = amount / rate;
 *   direction 'G' (gold -> amount): dGold = -convGold, dAmount = +convAmount
 *   direction 'A' (amount -> gold): the inverse.
 * The desktop is "unrounded" (float); the web computes exactly and posts gold
 * at 3dp and amount at 2dp (half-even) — the stored record keeps both.
 */
export function cvComplete(input: { convGold?: string; convAmount?: string; goldRate: string }): { convGold: string; convAmount: string } {
  if (input.convGold && !input.convAmount) {
    return { convGold: input.convGold, convAmount: dRound(dMul(input.convGold, input.goldRate, 10), 2) };
  }
  if (input.convAmount && !input.convGold) {
    return { convGold: dRound(dDiv(input.convAmount, input.goldRate, 10), 3), convAmount: input.convAmount };
  }
  if (input.convGold && input.convAmount) return { convGold: input.convGold, convAmount: input.convAmount };
  throw new Error('A conversion needs a gold weight or an amount');
}

export function cvDeltas(direction: string, convGold: string, convAmount: string): { dGold: string; dAmount: string } {
  if (direction === 'G') return { dGold: dNeg(convGold, 3), dAmount: convAmount };
  if (direction === 'A') return { dGold: convGold, dAmount: dNeg(convAmount, 2) };
  throw new Error(`Unknown conversion direction: ${direction}`);
}
