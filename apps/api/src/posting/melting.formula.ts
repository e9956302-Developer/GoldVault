import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

/** Issued pure content of one issue line (spec 9.6): Round(Gross * Purity / 96, 4). */
export function issuePure(grossWeight: string, purity: string): string {
  return dRound(dDiv(dMul(grossWeight, purity, 10), '96', 10), 4);
}

/**
 * Job loss (spec 9.6): Loss = Issued pure content - total pure returned -
 * charges taken in gold. Computed at 4dp, shown per receipt and per job.
 */
export function jobLoss(issuedPure: string, returnedPure: string, chargesGold: string): string {
  return dSub(dSub(issuedPure, returnedPure, 4), chargesGold, 4);
}

export function sumStrings(values: string[], scale: number): string {
  let total = '0';
  for (const v of values) total = dAdd(total, v, scale);
  return total;
}
