/**
 * Cast Calculator — exact calculation core (owner plan, 1 Jan 2027).
 *
 * "Use ALL the available gold, in one or many purities. For a target
 * final weight at a target purity, how much pure gold and how much
 * impurity must be added?"
 *
 *   S = total available weight          P = pure gold already available
 *   W = target final weight             T = target points out of 96
 *   R = W - S (remaining weight)
 *   pure to add     = W x T/96 - P
 *   impurity to add = R - pure to add
 *
 * Purity equivalence is exact: points = carat x 4;
 * impurity points = 96 - points. Every value is a BigInt rational —
 * no binary floating point anywhere in the calculation path (build
 * rule 3). Possible / not-possible is decided on the exact rational
 * BEFORE display rounding; displayed figures are rounded half-up
 * (on magnitude) to 3 decimal places.
 */

export type PurityMode = 'carat' | 'points' | 'impurity';

export interface CastLineInput {
  weight: string;
  purityMode: PurityMode;
  purity: string;
}

export interface CastCalculationInput {
  targetWeight: string;
  targetPurityMode: PurityMode;
  targetPurity: string;
  lines: CastLineInput[];
}

export type CastStatus = 'possible' | 'not_possible';
export type CastReason = 'too_impure' | 'too_pure' | 'available_exceeds_target' | null;

export interface CastLineResult {
  lineNo: number;
  weight: string;
  purityMode: PurityMode;
  purity: string;
  carat: string;
  points: string;
  impurityPoints: string;
  pureGold: string;
}

export interface CastCalculationResult {
  targetWeight: string;
  targetPurityMode: PurityMode;
  targetPurity: string;
  targetCarat: string;
  targetPoints: string;
  targetImpurityPoints: string;
  availableWeight: string;
  pureAvailable: string;
  remainingWeight: string;
  /** Algebraic quantities: negative when the target cannot be met at
   *  the requested weight (the guidance fields carry the instruction
   *  instead — a negative figure is never an instruction). */
  pureToAdd: string;
  impurityToAdd: string;
  status: CastStatus;
  reason: CastReason;
  /** too_impure: pure still short after adding all remaining weight
   *  as pure gold. Otherwise 0.000. */
  shortage: string;
  /** too_pure: pure gold already above the target's pure content. */
  excessPure: string;
  /** available_exceeds_target: available weight above target weight. */
  excessWeight: string;
  /** Purity actually reached at the target weight adding only the
   *  feasible kind (all pure when too impure, all impurity when too
   *  pure); the mixture purity as-is when available exceeds target;
   *  the target purity when possible. */
  highestReachableCarat: string;
  highestReachablePoints: string;
  /** Smallest final weight at which the target purity is reachable
   *  by adding ONE kind only, and that addition. Null when addition
   *  alone can never reach it (24-carat target with impurity already
   *  present; 0-point target with pure gold already present). When
   *  available weight already exceeds the target, the minimum final
   *  weight is the available weight itself with no addition. */
  minimumFinalWeight: string | null;
  minimumAddition: string | null;
  minimumAdditionKind: 'pure' | 'impurity' | null;
  /** Final check: the outcome of adding only the feasible kind up to
   *  the target weight (the exact target when possible; the available
   *  mixture as-is when it already exceeds the target). */
  finalWeight: string;
  finalPure: string;
  finalCarat: string;
  finalPoints: string;
  lines: CastLineResult[];
}

// ---- exact rational arithmetic (BigInt numerator / denominator) ----

interface Rat { n: bigint; d: bigint } // d > 0, fraction reduced

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) { const t = a % b; a = b; b = t; }
  return a === 0n ? 1n : a;
}

function rat(n: bigint, d: bigint = 1n): Rat {
  if (d < 0n) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

/** Parse a plain decimal string exactly ("21.5" -> 43/2). The service
 *  layer validates shape/range before this is called; anything else
 *  is a programming error, never silently coerced. */
export function parseDecimal(value: string): Rat {
  const s = String(value).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s) ?? /^(-?)\.(\d+)$/.exec(s);
  if (!m) throw new Error(`Not a plain decimal: ${value}`);
  const neg = m[1] === '-';
  const whole = m.length === 4 ? m[2] : '0';
  const frac = (m.length === 4 ? m[3] : m[2]) ?? '';
  const scale = 10n ** BigInt(frac.length);
  const n = BigInt(whole) * scale + (frac ? BigInt(frac) : 0n);
  return rat(neg ? -n : n, scale);
}

const ZERO: Rat = { n: 0n, d: 1n };
const add = (a: Rat, b: Rat): Rat => rat(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Rat, b: Rat): Rat => rat(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Rat, b: Rat): Rat => rat(a.n * b.n, a.d * b.d);
const div = (a: Rat, b: Rat): Rat => rat(a.n * b.d, a.d * b.n);
const cmp = (a: Rat, b: Rat): number => {
  const lhs = a.n * b.d;
  const rhs = b.n * a.d;
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
};
const isZero = (a: Rat): boolean => a.n === 0n;
const isNeg = (a: Rat): boolean => a.n < 0n;

/** Format at 3 decimal places, half-up on magnitude. "-0.000" is
 *  normalised to "0.000" so a boundary never displays as negative. */
export function format3(a: Rat): string {
  const scaled = a.n * 1000n;
  const neg = scaled < 0n;
  const mag = neg ? -scaled : scaled;
  let q = mag / a.d;
  const rem = mag % a.d;
  if (rem * 2n >= a.d) q += 1n;
  const whole = q / 1000n;
  const frac = (q % 1000n).toString().padStart(3, '0');
  return `${neg && q !== 0n ? '-' : ''}${whole.toString()}.${frac}`;
}

/** Purity in points out of 96, from any of the three entry modes. */
export function purityToPoints(mode: PurityMode, value: string): Rat {
  const v = parseDecimal(value);
  if (mode === 'carat') return mul(v, rat(4n));
  if (mode === 'impurity') return sub(rat(96n), v);
  return v; // points
}

function equivalents(points: Rat): { carat: string; points: string; impurityPoints: string } {
  return {
    carat: format3(div(points, rat(4n))),
    points: format3(points),
    impurityPoints: format3(sub(rat(96n), points)),
  };
}

export function computeCastCalculation(input: CastCalculationInput): CastCalculationResult {
  const W = parseDecimal(input.targetWeight);
  const T = purityToPoints(input.targetPurityMode, input.targetPurity);
  const targetEq = equivalents(T);

  let S = ZERO;
  let P = ZERO;
  const lines: CastLineResult[] = input.lines.map((line, i) => {
    const weight = parseDecimal(line.weight);
    const points = purityToPoints(line.purityMode, line.purity);
    const pure = div(mul(weight, points), rat(96n));
    S = add(S, weight);
    P = add(P, pure);
    const eq = equivalents(points);
    return {
      lineNo: i + 1,
      weight: format3(weight),
      purityMode: line.purityMode,
      purity: format3(parseDecimal(line.purity)),
      carat: eq.carat,
      points: eq.points,
      impurityPoints: eq.impurityPoints,
      pureGold: format3(pure),
    };
  });

  const R = sub(W, S);
  const pureToAdd = sub(div(mul(W, T), rat(96n)), P);
  const impurityToAdd = sub(R, pureToAdd);

  let status: CastStatus;
  let reason: CastReason;
  let shortage = ZERO;
  let excessPure = ZERO;
  let excessWeight = ZERO;
  let reachablePoints: Rat;
  let finalWeight: Rat;
  let finalPure: Rat;

  if (cmp(S, W) > 0) {
    // All available gold must be used, so the target weight is
    // already passed before any addition.
    status = 'not_possible';
    reason = 'available_exceeds_target';
    excessWeight = sub(S, W);
    reachablePoints = div(mul(P, rat(96n)), S); // mixture as-is
    finalWeight = S;
    finalPure = P;
  } else if (isNeg(pureToAdd)) {
    // Even adding all remaining weight as impurity leaves the final
    // purity above target.
    status = 'not_possible';
    reason = 'too_pure';
    excessPure = sub(ZERO, pureToAdd);
    reachablePoints = div(mul(P, rat(96n)), W);
    finalWeight = W;
    finalPure = P;
  } else if (isNeg(impurityToAdd)) {
    // Even adding all remaining weight as pure gold cannot reach
    // the target purity.
    status = 'not_possible';
    reason = 'too_impure';
    shortage = sub(ZERO, impurityToAdd);
    finalPure = add(P, R);
    reachablePoints = div(mul(finalPure, rat(96n)), W);
    finalWeight = W;
  } else {
    status = 'possible';
    reason = null;
    reachablePoints = T;
    finalWeight = W;
    finalPure = add(P, pureToAdd);
  }

  // Smallest final weight reaching the target purity by adding one
  // kind only. Mixture below target -> pure only:
  //   x = (T/96 x S - P) / (1 - T/96), impossible at T = 96 unless
  //   the mixture is already pure (then x = 0).
  // Mixture above target -> impurity only:
  //   final = P / (T/96), impossible at T = 0 unless no pure gold
  //   is present (then x = 0).
  // Mixture exactly at target -> no addition needed.
  let minimumFinalWeight: string | null;
  let minimumAddition: string | null;
  let minimumAdditionKind: 'pure' | 'impurity' | null;
  if (reason === 'available_exceeds_target') {
    minimumFinalWeight = format3(S);
    minimumAddition = format3(ZERO);
    minimumAdditionKind = null;
  } else {
    const mixturePureAtTarget = div(mul(S, T), rat(96n));
    const cmpMixture = cmp(P, mixturePureAtTarget);
    if (cmpMixture === 0) {
      minimumFinalWeight = format3(S);
      minimumAddition = format3(ZERO);
      minimumAdditionKind = null;
    } else if (cmpMixture < 0) {
      if (cmp(T, rat(96n)) === 0) {
        minimumFinalWeight = null;
        minimumAddition = null;
        minimumAdditionKind = null;
      } else {
        const x = div(
          sub(mixturePureAtTarget, P),
          sub(rat(1n), div(T, rat(96n))),
        );
        minimumFinalWeight = format3(add(S, x));
        minimumAddition = format3(x);
        minimumAdditionKind = 'pure';
      }
    } else if (isZero(T)) {
      minimumFinalWeight = null;
      minimumAddition = null;
      minimumAdditionKind = null;
    } else {
      const finalW = div(P, div(T, rat(96n)));
      minimumFinalWeight = format3(finalW);
      minimumAddition = format3(sub(finalW, S));
      minimumAdditionKind = 'impurity';
    }
  }

  const reachableEq = equivalents(reachablePoints);
  return {
    targetWeight: format3(W),
    targetPurityMode: input.targetPurityMode,
    targetPurity: format3(parseDecimal(input.targetPurity)),
    targetCarat: targetEq.carat,
    targetPoints: targetEq.points,
    targetImpurityPoints: targetEq.impurityPoints,
    availableWeight: format3(S),
    pureAvailable: format3(P),
    remainingWeight: format3(R),
    pureToAdd: format3(pureToAdd),
    impurityToAdd: format3(impurityToAdd),
    status,
    reason,
    shortage: format3(shortage),
    excessPure: format3(excessPure),
    excessWeight: format3(excessWeight),
    highestReachableCarat: reachableEq.carat,
    highestReachablePoints: reachableEq.points,
    minimumFinalWeight,
    minimumAddition,
    minimumAdditionKind,
    finalWeight: format3(finalWeight),
    finalPure: format3(finalPure),
    finalCarat: reachableEq.carat,
    finalPoints: reachableEq.points,
    lines,
  };
}
