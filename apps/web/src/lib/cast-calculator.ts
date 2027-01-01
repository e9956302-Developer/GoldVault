// Cast Calculator arithmetic (owner plan, 1 Jan 2027; RULES.md rule 62).
//
// Exact decimal arithmetic only: every value is a BigInt rational
// (numerator / denominator) from the typed string to the displayed
// figure. No binary floating point anywhere in the calculation path,
// so the Possible / Not possible decision is made on the exact value
// before any display rounding (plan section 5.6).
//
//   points = carat x 4;  impurity points = 96 - points
//   S = sum of available line weights (all available gold is used)
//   P = pure gold already available = sum(weight x points / 96)
//   R = remaining weight = target weight W - S
//   Pure gold to add = W x target points / 96 - P
//   Impurity to add  = R - Pure gold to add
// Possible exactly when both additions are >= 0.

export type PurityMode = 'carat' | 'points' | 'impurity';

export const PURITY_MODES: { mode: PurityMode; label: string; short: string; max: number }[] = [
  { mode: 'carat', label: 'Carat', short: 'Carat', max: 24 },
  { mode: 'points', label: 'Points / 96', short: 'Points', max: 96 },
  { mode: 'impurity', label: 'Impurity points / 96', short: 'Impurity', max: 96 },
];

export interface CastLineInput {
  weight: string;
  purityMode: PurityMode;
  purity: string;
  /** True when `purity` is the exact mode-conversion of a value
   *  entered at max 3dp in another mode (82.41 points displayed as
   *  20.6025 carat): up to 6dp is then valid, and the save payload
   *  carries the original mode/value the server stores at 3dp. */
  purityExact?: boolean;
}

export interface CastCalculatorInput {
  targetWeight: string;
  targetPurityMode: PurityMode;
  targetPurity: string;
  targetPurityExact?: boolean;
  lines: CastLineInput[];
}

// ---------------------------------------------------------------------------
// BigInt rational arithmetic
// ---------------------------------------------------------------------------

export interface Rational {
  n: bigint; // numerator (sign lives here)
  d: bigint; // denominator, always > 0
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rat(n: bigint, d: bigint = 1n): Rational {
  if (d === 0n) throw new Error('cast-calculator: zero denominator');
  let num = n;
  let den = d;
  if (den < 0n) {
    den = -den;
    num = -num;
  }
  const g = gcd(num, den);
  return { n: num / g, d: den / g };
}

const ZERO = rat(0n);
const ONE = rat(1n);

export const add = (a: Rational, b: Rational): Rational => rat(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rational, b: Rational): Rational => rat(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Rational, b: Rational): Rational => rat(a.n * b.n, a.d * b.d);
export const div = (a: Rational, b: Rational): Rational => rat(a.n * b.d, a.d * b.n);
export const neg = (a: Rational): Rational => rat(-a.n, a.d);
export const cmp = (a: Rational, b: Rational): number => {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
};
export const isNegative = (a: Rational): boolean => a.n < 0n;
export const isZero = (a: Rational): boolean => a.n === 0n;

/** Parse a plain decimal string exactly. Returns null for anything else. */
export function parseDecimal(raw: string | null | undefined): Rational | null {
  const text = String(raw ?? '').trim().replace(/,/g, '');
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!m) return null;
  const [, sign, intPart, fracPart = ''] = m;
  if (intPart === '' && fracPart === '') return null;
  const digits = `${intPart || '0'}${fracPart}`.replace(/^0+(?=\d)/, '');
  const value = rat(BigInt(digits || '0'), 10n ** BigInt(fracPart.length));
  return sign === '-' ? neg(value) : value;
}

/** Effective decimal places (trailing zeros do not count, matching
 *  the app-wide numeric rule in lib/numeric.ts). */
export function decimalPlaces(raw: string): number {
  const text = String(raw ?? '').trim().replace(/,/g, '');
  const dot = text.indexOf('.');
  if (dot === -1) return 0;
  return text.slice(dot + 1).replace(/0+$/, '').length;
}

/** Round half-up (ties away from zero) to `places`, returning the
 *  rounded value as an exact rational. */
export function roundTo(value: Rational, places: number): Rational {
  const scale = 10n ** BigInt(places);
  const scaledNum = value.n * scale;
  const negative = scaledNum < 0n;
  const absNum = negative ? -scaledNum : scaledNum;
  let quotient = absNum / value.d;
  const remainder = absNum % value.d;
  if (remainder * 2n >= value.d) quotient += 1n;
  return rat(negative ? -quotient : quotient, scale);
}

/** Fixed-place display string, half-up, with thousands grouping. */
export function formatDecimal(value: Rational, places = 3): string {
  const rounded = roundTo(value, places);
  const scale = 10n ** BigInt(places);
  // rounded is k / 10^places in lowest terms; recover k exactly.
  const k = (rounded.n * scale) / rounded.d;
  const negative = k < 0n;
  const abs = negative ? -k : k;
  const intPart = (abs / scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (places === 0) return `${negative ? '-' : ''}${intPart}`;
  const fracPart = (abs % scale).toString().padStart(places, '0');
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}

/** Trimmed display: up to `places` decimals, trailing zeros removed
 *  (purity equivalents: 21 carat, 82.4 points, 20.6025 carat). */
export function formatTrimmed(value: Rational, places = 6): string {
  const fixed = formatDecimal(value, places);
  if (!fixed.includes('.')) return fixed;
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

/** Exact decimal string when the rational terminates (denominator of
 *  the form 2^a x 5^b — always true for purity conversions), else a
 *  trimmed 6dp approximation. Used when switching purity mode so the
 *  same purity is preserved exactly. */
export function exactDecimalString(value: Rational): string {
  let den = value.d;
  while (den % 2n === 0n) den /= 2n;
  while (den % 5n === 0n) den /= 5n;
  if (den !== 1n) return formatTrimmed(value, 6);
  // Terminating: find the smallest places that represents it exactly.
  for (let places = 0; places <= 12; places += 1) {
    const scale = 10n ** BigInt(places);
    if ((value.n * scale) % value.d === 0n) return formatTrimmed(value, places);
  }
  return formatTrimmed(value, 6);
}

// ---------------------------------------------------------------------------
// Purity conversions
// ---------------------------------------------------------------------------

/** Points out of 96 for a purity entered in any mode; null if unparsable. */
export function purityPoints(mode: PurityMode, value: string): Rational | null {
  const parsed = parseDecimal(value);
  if (!parsed) return null;
  if (mode === 'carat') return mul(parsed, rat(4n));
  if (mode === 'impurity') return sub(rat(96n), parsed);
  return parsed;
}

export interface PurityEquivalents {
  carat: string;
  points: string;
  impurityPoints: string;
}

export function equivalentsFromPoints(points: Rational): PurityEquivalents {
  return {
    carat: formatTrimmed(div(points, rat(4n))),
    points: formatTrimmed(points),
    impurityPoints: formatTrimmed(sub(rat(96n), points)),
  };
}

export function purityEquivalents(mode: PurityMode, value: string): PurityEquivalents | null {
  const points = purityPoints(mode, value);
  return points ? equivalentsFromPoints(points) : null;
}

/** The same purity expressed in another mode, as an exact string for
 *  the input field. Null when the current value is blank/unparsable. */
export function convertPurityValue(value: string, from: PurityMode, to: PurityMode): string | null {
  if (from === to) return value;
  const points = purityPoints(from, value);
  if (!points) return null;
  if (to === 'carat') return exactDecimalString(div(points, rat(4n)));
  if (to === 'impurity') return exactDecimalString(sub(rat(96n), points));
  return exactDecimalString(points);
}

export function purityMax(mode: PurityMode): number {
  return mode === 'carat' ? 24 : 96;
}

// ---------------------------------------------------------------------------
// Validation — every field error together, keyed by field
// ---------------------------------------------------------------------------

export interface CastValidation {
  /** Keyed: targetWeight | targetPurity | line-<i>-weight | line-<i>-purity */
  fieldErrors: Record<string, string>;
  errors: string[];
}

function weightError(raw: string, label: string): string | null {
  const text = String(raw ?? '').trim();
  if (text === '') return `${label} is required.`;
  const value = parseDecimal(text);
  if (!value) return `${label} must be a number.`;
  if (isNegative(value)) return `${label} cannot be negative.`;
  if (decimalPlaces(text) > 3) return `${label} can have at most 3 decimal places.`;
  // Smallest positive 3dp weight; wording matches NumericInput's
  // minValue={0.001} field error exactly.
  if (isZero(value)) return `${label} must be at least 0.001.`;
  if (cmp(value, rat(1_000_000n)) > 0) return `${label} must not be more than 1,000,000.`;
  return null;
}

function purityError(raw: string, mode: PurityMode, label: string, exact = false): string | null {
  const text = String(raw ?? '').trim();
  if (text === '') return `${label} is required.`;
  const value = parseDecimal(text);
  if (!value) return `${label} must be a number.`;
  if (isNegative(value)) return `${label} cannot be negative.`;
  // Entered purity is max 3dp (server/DB store 3dp). The one
  // exception is an exact mode conversion of a 3dp entry
  // (82.41 points = 20.6025 carat, plan section 3.1: switching mode
  // converts the same purity and never changes the result) — the
  // save payload then carries the original mode/value.
  const maxPlaces = exact ? 6 : 3;
  if (decimalPlaces(text) > maxPlaces) return `${label} can have at most ${maxPlaces} decimal places.`;
  const max = purityMax(mode);
  if (cmp(value, rat(BigInt(max))) > 0) return `${label} must not be more than ${max}.`;
  return null;
}

export const isBlankLine = (line: CastLineInput): boolean =>
  line.weight.trim() === '' && line.purity.trim() === '';

export function validateCastCalculator(input: CastCalculatorInput): CastValidation {
  const fieldErrors: Record<string, string> = {};
  const targetWeight = weightError(input.targetWeight, 'Target weight (g)');
  if (targetWeight) fieldErrors.targetWeight = targetWeight;
  const targetPurity = purityError(input.targetPurity, input.targetPurityMode, 'Target purity', input.targetPurityExact);
  if (targetPurity) fieldErrors.targetPurity = targetPurity;

  let usedLines = 0;
  input.lines.forEach((line, i) => {
    if (isBlankLine(line)) return; // completely blank extra lines are ignored
    usedLines += 1;
    const w = weightError(line.weight, `Line ${i + 1} weight (g)`);
    if (w) fieldErrors[`line-${i}-weight`] = w;
    const p = purityError(line.purity, line.purityMode, `Line ${i + 1} purity`, line.purityExact);
    if (p) fieldErrors[`line-${i}-purity`] = p;
  });
  if (usedLines === 0 && !fieldErrors['line-0-weight']) {
    fieldErrors['line-0-weight'] = 'At least one available gold line is required.';
  }
  return { fieldErrors, errors: Object.values(fieldErrors) };
}

// ---------------------------------------------------------------------------
// Calculation
// ---------------------------------------------------------------------------

export type CastStatus = 'possible' | 'not_possible';
export type CastReason = 'possible' | 'too_impure' | 'too_pure' | 'exceeds_target';

export interface CastLineResult {
  /** Index into the input lines array. */
  index: number;
  weight: string;
  carat: string;
  points: string;
  impurityPoints: string;
  pureGold: string;
}

export interface CastResult {
  status: CastStatus;
  reason: CastReason;
  targetWeight: string;
  target: PurityEquivalents;
  availableWeight: string;
  pureAvailable: string;
  remainingWeight: string;
  /** Exact additions; negative only when not possible (never shown as
   *  an instruction — the guidance figures carry the meaning). */
  pureToAdd: string;
  impurityToAdd: string;
  pureToAddNegative: boolean;
  impurityToAddNegative: boolean;
  pureToAddZero: boolean;
  impurityToAddZero: boolean;
  /** Guidance figures (null when not applicable / unreachable). */
  shortage: string | null;
  excessPure: string | null;
  excessWeight: string | null;
  /** Purity reachable at the target weight (all remaining added as
   *  pure when too impure, as impurity when too pure); the available
   *  mixture purity when available weight already exceeds target. */
  reachableCarat: string | null;
  reachablePoints: string | null;
  minimumFinalWeight: string | null;
  minimumAddition: string | null;
  minimumAdditionKind: 'pure' | 'impurity' | null;
  /** Why no addition can reach the target (24-carat / 0-point edge). */
  unreachableNote: string | null;
  /** Final check from the DISPLAYED (3dp) addition quantities. */
  finalWeight: string;
  finalPure: string;
  finalCarat: string;
  finalPoints: string;
  /** Non-zero only when 3dp rounding of the two additions shifts the
   *  final weight off target by a sub-milligram step (plan 5.6). */
  roundingDifference: string | null;
  lines: CastLineResult[];
}

/**
 * Compute the calculation, or null when the input is incomplete or
 * invalid (validateCastCalculator carries the field errors). Blank
 * extra lines are ignored; a half-filled line makes the whole input
 * incomplete rather than being silently dropped.
 */
export function calculateCast(input: CastCalculatorInput): CastResult | null {
  if (validateCastCalculator(input).errors.length > 0) return null;

  const W = parseDecimal(input.targetWeight) as Rational;
  const T = purityPoints(input.targetPurityMode, input.targetPurity) as Rational;

  let S = ZERO;
  let P = ZERO;
  const lines: CastLineResult[] = [];
  input.lines.forEach((line, index) => {
    if (isBlankLine(line)) return;
    const weight = parseDecimal(line.weight) as Rational;
    const points = purityPoints(line.purityMode, line.purity) as Rational;
    const pure = div(mul(weight, points), rat(96n));
    S = add(S, weight);
    P = add(P, pure);
    const eq = equivalentsFromPoints(points);
    lines.push({
      index,
      weight: formatDecimal(weight),
      carat: eq.carat,
      points: eq.points,
      impurityPoints: eq.impurityPoints,
      pureGold: formatDecimal(pure),
    });
  });

  const R = sub(W, S);
  const pureToAdd = sub(div(mul(W, T), rat(96n)), P);
  const impurityToAdd = sub(R, pureToAdd);
  const possible = !isNegative(pureToAdd) && !isNegative(impurityToAdd);
  const exceeds = cmp(S, W) > 0;

  let reason: CastReason = 'possible';
  if (!possible) {
    reason = exceeds ? 'exceeds_target' : isNegative(pureToAdd) ? 'too_pure' : 'too_impure';
  }

  // Guidance.
  let shortage: Rational | null = null;
  let excessPure: Rational | null = null;
  let excessWeight: Rational | null = null;
  let reachablePoints: Rational | null = null;
  let minimumFinalWeight: Rational | null = null;
  let minimumAddition: Rational | null = null;
  let minimumAdditionKind: 'pure' | 'impurity' | null = null;
  let unreachableNote: string | null = null;

  if (!possible) {
    if (exceeds) {
      excessWeight = sub(S, W);
      // The available mixture as-is (all of it must be used).
      reachablePoints = div(mul(P, rat(96n)), S);
    } else if (isNegative(pureToAdd)) {
      excessPure = neg(pureToAdd);
      // All remaining weight added as impurity.
      reachablePoints = div(mul(P, rat(96n)), W);
    } else {
      shortage = sub(pureToAdd, R);
      // All remaining weight added as pure gold.
      reachablePoints = div(mul(add(P, R), rat(96n)), W);
    }

    // Smallest final weight at which the target purity is reachable
    // by adding one kind only; mixture purity vs target decides the
    // kind. When the available weight already exceeds the target
    // (plan 5.3) the minimum possible final weight is the available
    // weight itself before any addition — the same figure the
    // server stores on the saved record.
    const mixturePoints = div(mul(P, rat(96n)), S);
    if (exceeds) {
      minimumFinalWeight = S;
      minimumAddition = ZERO;
      minimumAdditionKind = null;
    } else if (cmp(mixturePoints, T) < 0) {
      // Too impure: add pure gold only.
      // x = (T/96 x S - P) / (1 - T/96) = (T x S - 96P) / (96 - T)
      if (cmp(T, rat(96n)) >= 0) {
        unreachableNote = '24 carat cannot be reached by adding gold while impurity is present.';
      } else {
        const x = div(sub(mul(T, S), mul(rat(96n), P)), sub(rat(96n), T));
        minimumAddition = x;
        minimumAdditionKind = 'pure';
        minimumFinalWeight = add(S, x);
      }
    } else if (cmp(mixturePoints, T) > 0) {
      // Too pure: add impurity only. Final weight = P / (T/96).
      if (isZero(T)) {
        unreachableNote = '0 points cannot be reached by adding impurity while pure gold is present.';
      } else {
        const finalW = div(mul(P, rat(96n)), T);
        minimumAddition = sub(finalW, S);
        minimumAdditionKind = 'impurity';
        minimumFinalWeight = finalW;
      }
    }
  }

  // Final check from the displayed addition quantities (plan 5.6):
  // available weight is exact at 3dp; the two additions are rounded
  // to 3dp for display, and any resulting sub-milligram difference
  // from the target weight is stated, never hidden.
  const displayedPure = roundTo(pureToAdd, 3);
  const displayedImpurity = roundTo(impurityToAdd, 3);
  const finalWeight = add(S, add(displayedPure, displayedImpurity));
  const finalPure = add(P, displayedPure);
  const finalPoints = isZero(finalWeight) ? ZERO : div(mul(finalPure, rat(96n)), finalWeight);
  const roundingDiff = sub(finalWeight, W);

  return {
    status: possible ? 'possible' : 'not_possible',
    reason,
    targetWeight: formatDecimal(W),
    target: equivalentsFromPoints(T),
    availableWeight: formatDecimal(S),
    pureAvailable: formatDecimal(P),
    remainingWeight: formatDecimal(R),
    pureToAdd: formatDecimal(pureToAdd),
    impurityToAdd: formatDecimal(impurityToAdd),
    pureToAddNegative: isNegative(pureToAdd),
    impurityToAddNegative: isNegative(impurityToAdd),
    pureToAddZero: isZero(pureToAdd),
    impurityToAddZero: isZero(impurityToAdd),
    shortage: shortage ? formatDecimal(shortage) : null,
    excessPure: excessPure ? formatDecimal(excessPure) : null,
    excessWeight: excessWeight ? formatDecimal(excessWeight) : null,
    reachableCarat: reachablePoints ? formatTrimmed(div(reachablePoints, rat(4n)), 3) : null,
    reachablePoints: reachablePoints ? formatTrimmed(reachablePoints, 3) : null,
    minimumFinalWeight: minimumFinalWeight ? formatDecimal(minimumFinalWeight) : null,
    minimumAddition: minimumAddition ? formatDecimal(minimumAddition) : null,
    minimumAdditionKind,
    unreachableNote,
    finalWeight: formatDecimal(finalWeight),
    finalPure: formatDecimal(finalPure),
    finalCarat: formatTrimmed(div(finalPoints, rat(4n)), 3),
    finalPoints: formatTrimmed(finalPoints, 3),
    roundingDifference: isZero(roundingDiff) ? null : formatDecimal(roundingDiff),
    lines,
  };
}

// ---------------------------------------------------------------------------
// Display helpers for server record strings (already exact decimals)
// ---------------------------------------------------------------------------

/** Format a server decimal string to 3dp exactly; em dash when absent. */
export function formatWeightString(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '—';
  const parsed = parseDecimal(String(raw));
  return parsed ? formatDecimal(parsed) : String(raw);
}

/** Trimmed purity display for a server decimal string. */
export function formatPurityString(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '—';
  const parsed = parseDecimal(String(raw));
  return parsed ? formatTrimmed(parsed, 3) : String(raw);
}

export { ZERO as RATIONAL_ZERO, ONE as RATIONAL_ONE };
