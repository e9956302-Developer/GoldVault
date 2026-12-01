import { dAdd, dDiv, dMul, dNeg, dRound } from './dec';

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

export interface ScLine {
  productId: string;
  qty: string;
  weight: string;
}

/**
 * Stock Conversion movements (spec section 5, generalized by decision 24):
 * OUT lines leave stock, IN lines enter stock. Movements are aggregated per
 * product, so a product appearing on both sides (or on several lines) nets
 * into a single stock delta. A Return applies the same list negated.
 */
export function scMovements(outLines: ScLine[], inLines: ScLine[]): { productId: string; dQty: string; dWeight: string }[] {
  const byProduct = new Map<string, { qty: string; weight: string }>();
  const add = (line: ScLine, sign: 1 | -1) => {
    const cur = byProduct.get(line.productId) ?? { qty: '0', weight: '0' };
    const q = sign === 1 ? line.qty : dNeg(line.qty, 3);
    const w = sign === 1 ? line.weight : dNeg(line.weight, 3);
    byProduct.set(line.productId, {
      qty: dAdd(cur.qty, q, 3),
      weight: dAdd(cur.weight, w, 3),
    });
  };
  for (const line of outLines) add(line, -1);
  for (const line of inLines) add(line, 1);
  return [...byProduct.entries()].map(([productId, v]) => ({ productId, dQty: v.qty, dWeight: v.weight }));
}
