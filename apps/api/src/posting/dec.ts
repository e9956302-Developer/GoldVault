/**
 * Exact decimal arithmetic (build rule 3: no binary floating point anywhere
 * in a calculation path). Values are decimal strings; internally BigInt
 * counts of the smallest unit, so add/subtract/negate are exact.
 *
 * Rounding is HALF-EVEN (banker's), matching .NET decimal.Round — the
 * desktop helpers' behaviour — at every point a scale is reduced.
 */
const WORK_SCALE = 10;

function toUnits(value: string, scale: number): bigint {
  const s = String(value ?? '0').trim();
  const negative = s.startsWith('-');
  const [intPart, fracRaw = ''] = s.replace(/^[+-]/, '').split('.');
  let frac = fracRaw;
  let carry = 0n;
  if (frac.length > scale) {
    const kept = frac.slice(0, scale);
    const rest = frac.slice(scale);
    frac = kept;
    const first = rest[0];
    if (first > '5' || (first === '5' && /[1-9]/.test(rest.slice(1)))) {
      carry = 1n;
    } else if (first === '5' && scale === 0) {
      carry = 1n; // money: nearest rupee, .5 up (owner rule)
    } else if (first === '5') {
      // exactly half: round to even
      const lastKept = kept.length > 0 ? kept[kept.length - 1] : (intPart[intPart.length - 1] ?? '0');
      if (Number(lastKept) % 2 === 1) carry = 1n;
    }
  }
  frac = frac.padEnd(scale, '0');
  const units = BigInt(intPart || '0') * 10n ** BigInt(scale) + BigInt(frac || '0') + carry;
  return negative ? -units : units;
}

function fromUnits(units: bigint, scale: number): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const base = 10n ** BigInt(scale);
  const intPart = abs / base;
  if (scale === 0) return `${negative ? '-' : ''}${intPart.toString()}`;
  const fracPart = (abs % base).toString().padStart(scale, '0');
  return `${negative ? '-' : ''}${intPart.toString()}.${fracPart}`;
}

function divRoundHalfEven(numerator: bigint, denominator: bigint): bigint {
  // BigInt division truncates toward zero; adjust to nearest, ties to even.
  const q = numerator / denominator;
  const r = numerator % denominator;
  if (r === 0n) return q;
  const twice = (r < 0n ? -r : r) * 2n;
  const den = denominator < 0n ? -denominator : denominator;
  const step = numerator < 0n !== denominator < 0n ? -1n : 1n;
  if (twice > den) return q + step;
  if (twice < den) return q;
  return q % 2n === 0n ? q : q + step; // tie: to even
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  const q = numerator / denominator;
  const r = numerator % denominator;
  if (r === 0n) return q;
  const twice = (r < 0n ? -r : r) * 2n;
  const den = denominator < 0n ? -denominator : denominator;
  const step = numerator < 0n !== denominator < 0n ? -1n : 1n;
  return twice >= den ? q + step : q;
}

export const GOLD_SCALE = 3;
export const MONEY_SCALE = 0; // integer rupees (owner rule); .5 rounds up

export function dAdd(a: string, b: string, scale: number): string {
  return fromUnits(toUnits(a, scale) + toUnits(b, scale), scale);
}
export function dSub(a: string, b: string, scale: number): string {
  return fromUnits(toUnits(a, scale) - toUnits(b, scale), scale);
}
export function dNeg(a: string, scale: number): string {
  return fromUnits(-toUnits(a, scale), scale);
}
export function dIsNegative(a: string, scale: number): boolean {
  return toUnits(a, scale) < 0n;
}
export function dIsZero(a: string, scale: number): boolean {
  return toUnits(a, scale) === 0n;
}
/** Round a value to dp decimal places, half-even (the desktop's decimal.Round). */
export function dRound(a: string, dp: number): string {
  return fromUnits(toUnits(a, dp), dp);
}
/** Round half-UP (ties away from zero) at dp places. Gold Cast chain only
 *  (owner worked example, 16 Dec 2026: 10.0625 -> 10.063 at 3dp). */
export function dRoundHalfUp(a: string, dp: number): string {
  const units = toUnits(a, WORK_SCALE);
  const divisor = 10n ** BigInt(WORK_SCALE - dp);
  return fromUnits(divRoundHalfUp(units, divisor), dp);
}
/** Exact multiply, result rounded half-even at dp places. */
export function dMul(a: string, b: string, dp: number): string {
  const ua = toUnits(a, WORK_SCALE);
  const ub = toUnits(b, WORK_SCALE);
  const product = ua * ub; // scale 2*WORK_SCALE
  const divisor = 10n ** BigInt(2 * WORK_SCALE - dp);
  return fromUnits(dp === 0 ? divRoundHalfUp(product, divisor) : divRoundHalfEven(product, divisor), dp);
}
/** Exact divide, result rounded half-even at dp places. */
export function dDiv(a: string, b: string, dp: number): string {
  const ua = toUnits(a, WORK_SCALE);
  const ub = toUnits(b, WORK_SCALE);
  if (ub === 0n) throw new Error('Division by zero');
  const numerator = ua * 10n ** BigInt(dp);
  return fromUnits(dp === 0 ? divRoundHalfUp(numerator, ub) : divRoundHalfEven(numerator, ub), dp);
}
