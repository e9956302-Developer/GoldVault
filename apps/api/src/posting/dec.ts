/**
 * Exact decimal string arithmetic at a fixed scale (build rule 3: no binary
 * floating point anywhere in a calculation path). Values are decimal strings;
 * internally they are BigInt counts of the smallest unit (10^-scale), so
 * add/subtract/negate are exact. Inputs with more decimals than the scale are
 * rounded half-up, matching the desktop helpers' working precision.
 */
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
    if (rest[0] >= '5') carry = 1n;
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
  const fracPart = (abs % base).toString().padStart(scale, '0');
  return `${negative ? '-' : ''}${intPart.toString()}.${fracPart}`;
}

export const GOLD_SCALE = 3;
export const MONEY_SCALE = 2;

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
