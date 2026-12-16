// Shared numeric field rules (owner, 16 Dec 2026): every field where a
// number is expected is checked in the form and again on the server.
// Owner rule (16 Dec 2026): weights/gold decimal max 3dp; money
// (amount/rate/labour/salary) whole rupees only, no paisa; other
// user-entered decimals (factor/purity/waste/percent) capped at 3dp.
export type NumericKind =
  | 'weight' | 'gold' | 'signedWeight' | 'signedGold' | 'qty'
  | 'amount' | 'signedAmount' | 'rate'
  | 'percent' | 'purity96' | 'count'
  | 'factor' | 'factorOrZero' | 'waste' | 'decimal' | 'integerFactor' | 'integerFactorOrZero';

export interface NumericRules {
  decimals: number;
  min: number;          // inclusive unless minExclusive
  minExclusive?: boolean;
  max: number;
  allowNegative?: boolean;
  whole?: boolean;
}

export const NUMERIC_RULES: Record<NumericKind, NumericRules> = {
  weight:       { decimals: 3, min: 0, max: 1_000_000 },
  gold:         { decimals: 3, min: 0, max: 1_000_000 },
  signedWeight: { decimals: 3, min: -1_000_000, max: 1_000_000, allowNegative: true },
  signedGold:   { decimals: 3, min: -1_000_000, max: 1_000_000, allowNegative: true },
  qty:          { decimals: 3, min: 0, max: 1_000_000 },
  amount:       { decimals: 0, min: 0, max: 999_999_999_999, whole: true },
  signedAmount: { decimals: 0, min: -999_999_999_999, max: 999_999_999_999, allowNegative: true, whole: true },
  rate:         { decimals: 0, min: 0, minExclusive: true, max: 10_000_000, whole: true },
  percent:      { decimals: 3, min: 0, max: 100 },
  purity96:     { decimals: 3, min: 0, max: 96 },
  count:        { decimals: 0, min: 0, max: 1_000_000, whole: true },
  factor:       { decimals: 3, min: 0, minExclusive: true, max: 10_000 },
  factorOrZero: { decimals: 3, min: 0, max: 10_000 },
  waste:        { decimals: 3, min: 0, max: 100 },
  decimal:      { decimals: 3, min: 0, max: 999_999_999_999 },
  // Product factors (owner, 16 Dec 2026): integer only, no decimal.
  integerFactor:       { decimals: 0, min: 0, minExclusive: true, max: 10_000, whole: true },
  integerFactorOrZero: { decimals: 0, min: 0, max: 10_000, whole: true },
};

export interface NumericOptions {
  kind?: NumericKind;
  label?: string;
  required?: boolean;
  minValue?: number;
  maxValue?: number;
  decimals?: number;
}

export function numericRules(opts: NumericOptions): NumericRules {
  const base = NUMERIC_RULES[opts.kind ?? 'decimal'];
  return {
    ...base,
    decimals: opts.decimals ?? base.decimals,
    min: opts.minValue ?? base.min,
    // An explicit minimum is inclusive (e.g. count min 1, amount min 1).
    minExclusive: opts.minValue !== undefined ? false : base.minExclusive,
    max: opts.maxValue ?? base.max,
  };
}

const fmtBound = (n: number) => n.toLocaleString('en-PK', { maximumFractionDigits: 3 });

/**
 * Canonical whole-number string for a value that IS whole but arrives
 * formatted — branch/document rates are stored numeric(18,2), so the API
 * returns "33500.00" (and a paste may carry "33,500.00"). That is a
 * whole number, never a "must be a whole number" error (owner bug,
 * 17 Dec 2026). Returns null when the value is not whole-formatted.
 */
export function normalizeWholeValue(raw: string | number | null | undefined, opts: NumericOptions = {}): string | null {
  if (!numericRules(opts).whole) return null;
  const text = raw === null || raw === undefined ? '' : String(raw).trim().replace(/,/g, '');
  const m = /^(-?\d+)(?:\.0+)?$/.exec(text);
  return m ? m[1] : null;
}

/** Validate a raw field value. Returns a plain error message or null. */
export function validateNumeric(raw: string | number | null | undefined, opts: NumericOptions = {}): string | null {
  const label = opts.label || 'Value';
  const rules = numericRules(opts);
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  if (text === '') return opts.required ? `${label} is required.` : null;
  const cleaned = text.replace(/,/g, '');
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return `${label} must be a number.`;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return `${label} must be a number.`;
  if (!rules.allowNegative && n < 0) return `${label} cannot be negative.`;
  const dot = cleaned.indexOf('.');
  // Trailing zeros are not decimal places: "33500.00" (numeric(18,2)
  // from the API) is whole; only a non-zero fraction counts.
  const places = dot === -1 ? 0 : cleaned.slice(dot + 1).replace(/0+$/, '').length;
  if (rules.whole && places > 0) return `${label} must be a whole number.`;
  if (places > rules.decimals) {
    return `${label} can have at most ${rules.decimals} decimal place${rules.decimals === 1 ? '' : 's'}.`;
  }
  if (rules.minExclusive ? n <= rules.min : n < rules.min) {
    return rules.minExclusive && rules.min === 0
      ? `${label} must be greater than zero.`
      : `${label} must be at least ${fmtBound(rules.min)}.`;
  }
  if (n > rules.max) return `${label} must not be more than ${fmtBound(rules.max)}.`;
  return null;
}

/**
 * Partial-typing check used by NumericInput: is this in-progress text
 * allowed to enter the field at all? Returns the rejection message.
 */
export function numericTypingError(next: string, opts: NumericOptions = {}): string | null {
  const label = opts.label || 'Value';
  const rules = numericRules(opts);
  if (next === '') return null;
  if (next === '.') return rules.whole ? `${label} must be a whole number.` : null;
  if (next === '-') return rules.allowNegative ? null : `${label} cannot be negative.`;
  if (next.includes('-') && !rules.allowNegative) return `${label} cannot be negative.`;
  if (!/^-?[\d,]*(\.\d*)?$/.test(next)) return `${label} must be a number.`;
  const dot = next.indexOf('.');
  if (dot !== -1) {
    if (rules.whole) return `${label} must be a whole number.`;
    if (next.length - dot - 1 > rules.decimals) {
      return `${label} can have at most ${rules.decimals} decimal place${rules.decimals === 1 ? '' : 's'}.`;
    }
  }
  const intDigits = next.replace(/^-/, '').split('.')[0].replace(/,/g, '').length;
  const maxIntDigits = String(Math.floor(Math.abs(rules.max))).length;
  if (intDigits > maxIntDigits) return `${label} must not be more than ${fmtBound(rules.max)}.`;
  return null;
}

/**
 * Save-time guard: collect every visible NumericInput error on the page
 * (all listed together), reveal them, focus the first, return messages.
 * Empty array = all numeric fields valid, save may proceed.
 */
export function numericFieldErrors(): string[] {
  if (typeof document === 'undefined') return [];
  // Contact fields (mobile/CNIC/email) join the same list so every
  // field error is shown together on save (owner, 16 Dec 2026).
  const inputs = [...document.querySelectorAll<HTMLInputElement>('input[data-numeric-kind], input[data-contact-kind]')]
    .filter((el) => !el.readOnly && !el.disabled && el.offsetParent !== null);
  const bad = inputs.filter((el) => el.dataset.numericError || el.dataset.contactError);
  if (bad.length === 0) return [];
  for (const el of bad) {
    el.dispatchEvent(new CustomEvent('gv-numeric-show'));
    el.dispatchEvent(new CustomEvent('gv-contact-show'));
  }
  bad[0].focus();
  bad[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  return [...new Set(bad.map((el) => (el.dataset.numericError || el.dataset.contactError) as string))];
}
