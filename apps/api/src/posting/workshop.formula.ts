import { dAdd, dDiv, dMul, dRound, dSub } from './dec';

/** Expected wastage (spec 7.3): per_10g = grams lost per 10 g issued;
 *  percent = percentage of issued weight. One method per company setting. */
export function expectedLoss(issuedWeight: string, method: string, rate: string): string {
  if (method === 'percent') {
    return dRound(dDiv(dMul(issuedWeight, rate, 10), '100', 10), 3);
  }
  return dRound(dDiv(dMul(issuedWeight, rate, 10), '10', 10), 3);
}

/** Excess loss = actual - expected, never less than zero (spec 7.3). */
export function excessLoss(actualLoss: string, expected: string): string {
  const diff = dSub(actualLoss, expected, 3);
  return Number(diff) > 0 ? diff : '0.000';
}

/**
 * Job figures (spec 7.1/7.2): withKarigar is what the karigar's material
 * balance still carries for this job; unsettledLoss is the part of the
 * issued weight neither returned nor yet settled as loss (it equals
 * withKarigar until charges in gold re-add an owed amount).
 */
export function jobFigures(issued: string, returned: string, settledLoss: string, chargedGold: string) {
  const withKarigar = dAdd(dSub(dSub(issued, returned, 3), settledLoss, 3), chargedGold, 3);
  return { withKarigar };
}
