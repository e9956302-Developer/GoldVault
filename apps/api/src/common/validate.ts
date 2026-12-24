import { BadRequestException } from '@nestjs/common';
import { dIsNegative, dIsZero, dSub } from '../posting/dec';

/**
 * Range/business validation for values that feed financial calculations
 * (owner request, REQ-125). DTO decorators check shape; this layer checks
 * that a well-formed value is also a SANE one — no negative weights, no
 * purity above the 96 scale, no discount over 100%, no division factors of
 * zero. Every message names the field so the user can fix the exact input.
 * The full rule table lives in docs/phase6/VALIDATION_MATRIX.md.
 */
const DECIMAL_RE = /^-?(\d+(\.\d*)?|\.\d+)$/;
const GROUPED_RE = /^-?\d{1,3}(,\d{3})+(\.\d*)?$/;

/** Normalise a numeric input: comma grouping accepted ("1,234.50" ->
 *  "1234.50"), leading-dot decimals accepted (".500" -> "0.500",
 *  owner bug 16 Dec 2026), trailing dot dropped ("5." -> "5"); text,
 *  exponents, NaN/Infinity, booleans and objects refused.
 *  Returns null when the value is not a plain decimal at all. */
export function normalizeNumeric(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const s = String(value);
    return DECIMAL_RE.test(s) ? s : null;
  }
  if (typeof value !== 'string') return null;
  let s = value.trim();
  if (GROUPED_RE.test(s)) s = s.replace(/,/g, '');
  if (!DECIMAL_RE.test(s)) return null;
  if (s.startsWith('-.')) s = `-0${s.slice(1)}`;
  else if (s.startsWith('.')) s = `0${s}`;
  if (s.endsWith('.')) s = s.slice(0, -1);
  return s;
}

export interface VDecOpts {
  min?: string;
  max?: string;
  minExclusive?: boolean;
  required?: boolean;
  /** Maximum decimal places (stored scale); excess is refused, never rounded silently. */
  maxDecimals?: number;
  /** Message suffix when maxDecimals is 0 (money: ' (no paisa)'). */
  wholeSuffix?: string;
}

export function vDec(value: unknown, field: string, opts: VDecOpts = {}): string {
  if (value === undefined || value === null || value === '') {
    if (opts.required) throw new BadRequestException(`${field} is required`);
    return '0';
  }
  const s = normalizeNumeric(value);
  if (s === null) throw new BadRequestException(`${field} must be a number`);
  if (opts.maxDecimals !== undefined) {
    // Trailing zeros are not decimal places: a stored numeric(18,2)
    // rate sent back unchanged ("33500.00") is whole and must save;
    // only a non-zero fraction counts (owner bug, 17 Dec 2026).
    const decimals = s.includes('.') ? s.split('.')[1].replace(/0+$/, '').length : 0;
    if (decimals > opts.maxDecimals) {
      throw new BadRequestException(
        opts.maxDecimals === 0 ? `${field} must be a whole number${opts.wholeSuffix ?? ''}` : `${field} can have at most ${opts.maxDecimals} decimal place${opts.maxDecimals === 1 ? '' : 's'}`,
      );
    }
  }
  if (opts.min !== undefined) {
    const diff = dSub(s, opts.min, 10);
    if (dIsNegative(diff, 10) || (opts.minExclusive && dIsZero(diff, 10))) {
      throw new BadRequestException(
        opts.minExclusive ? `${field} must be greater than ${opts.min}` : `${field} cannot be less than ${opts.min}`,
      );
    }
  }
  if (opts.max !== undefined) {
    const diff = dSub(s, opts.max, 10);
    if (!dIsNegative(diff, 10) && !dIsZero(diff, 10)) {
      throw new BadRequestException(`${field} cannot be more than ${opts.max}`);
    }
  }
  return s;
}

/** Decimal >= 0 (most money/weight/rate fields). */
export const vNonNeg = (value: unknown, field: string) => vDec(value, field, { min: '0' });
/** Decimal > 0 (line weights, amounts that must move something). */
export const vPositive = (value: unknown, field: string) => vDec(value, field, { min: '0', minExclusive: true });
/** Percentage 0..100 (discount %, deduction %). */
export const vPct = (value: unknown, field: string) => vDec(value, field, { min: '0', max: '100' });
/** Purity on the 96 scale: > 0 and <= 96. */
export const vPurity96 = (value: unknown, field: string) => vDec(value, field, { min: '0', minExclusive: true, max: '96' });

/**
 * Numeric field classes (owner, 16 Dec 2026 — checks on every field where a
 * number is expected, whole application). Decimal places follow the stored
 * scales; upper bounds are generous sanity ceilings, far above real trade,
 * so an extra typed zero is caught instead of posting.
 */
export const NUMERIC_LIMITS = {
  weight: '10000000', // grams (10 tonnes)
  amount: '1000000000000', // Rs 1 trillion
  rate: '10000000', // Rs per gram/tola
  factor: '100000',
  count: 100000,
} as const;

/** Weight in grams: >= 0 (or > 0 when required), max 3 decimals. */
export const vWeight = (value: unknown, field: string, opts: { positive?: boolean; required?: boolean } = {}) =>
  vDec(value, field, {
    min: '0', minExclusive: !!opts.positive, required: opts.required,
    max: NUMERIC_LIMITS.weight, maxDecimals: 3,
  });
/** Gold leg in grams: max 3 decimals (owner rule), >= 0. */
export const vGold = (value: unknown, field: string, opts: { positive?: boolean; required?: boolean } = {}) =>
  vDec(value, field, {
    min: '0', minExclusive: !!opts.positive, required: opts.required,
    max: NUMERIC_LIMITS.weight, maxDecimals: 3,
  });
/** Money (Rs): integers only, no paisa (owner rule). */
export const vAmount = (value: unknown, field: string, opts: { positive?: boolean; required?: boolean } = {}) =>
  vDec(value, field, {
    min: '0', minExclusive: !!opts.positive, required: opts.required,
    max: NUMERIC_LIMITS.amount, maxDecimals: 0, wholeSuffix: ' (no paisa)',
  });
/** Gold/conversion rate: integer rupees, > 0. */
export const vRate = (value: unknown, field: string) =>
  vDec(value, field, { min: '0', minExclusive: true, required: true, max: NUMERIC_LIMITS.rate, maxDecimals: 0, wholeSuffix: ' (no paisa)' });
/** Factor (waste, labour/polish/workshop rates): max 3 decimals (owner rule). */
export const vFactor = (value: unknown, field: string, opts: { positive?: boolean } = {}) =>
  vDec(value, field, {
    min: '0', minExclusive: !!opts.positive, max: NUMERIC_LIMITS.factor, maxDecimals: 3,
  });
/** Whole-number factor (owner, 16 Dec 2026): impurity factor, div factor
 *  and multiplication factor are integers — no decimal places. */
export const vWholeFactor = (value: unknown, field: string, opts: { positive?: boolean } = {}) =>
  vDec(value, field, {
    min: '0', minExclusive: !!opts.positive, max: NUMERIC_LIMITS.factor, maxDecimals: 0,
  });
/** Impurity factor (owner, 16 Dec 2026): true impurity out of 96 —
 *  whole number 0..96 (0 = pure, 96 = fully impure, net weight 0). */
export const vImpurityFactor = (value: unknown, field: string) =>
  vDec(value, field, { min: '0', max: '96', maxDecimals: 0 });

export function vInt(
  value: unknown,
  field: string,
  opts: { min?: number; max?: number; required?: boolean } = {},
): number {
  if (value === undefined || value === null || value === '') {
    if (opts.required) throw new BadRequestException(`${field} is required`);
    return 0;
  }
  const normalized = normalizeNumeric(value);
  const n = normalized === null ? NaN : Number(normalized);
  if (!Number.isInteger(n)) throw new BadRequestException(`${field} must be a whole number`);
  if (opts.min !== undefined && n < opts.min) throw new BadRequestException(`${field} cannot be less than ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw new BadRequestException(`${field} cannot be more than ${opts.max}`);
  return n;
}

/**
 * Typed fields (owner, 16 Dec 2026): where a mobile number / CNIC /
 * email is expected, only that type of data is allowed, with format
 * guidance in the error. One normaliser per type, used by the global
 * guard on every endpoint and by services directly, so the stored
 * form is always canonical:
 *   mobile  03XX-XXXXXXX   (+92 / 0092 / 92 prefixes accepted)
 *   phone   mobile OR landline 0XX(X)-XXXXXX(X) (owner, 16 Dec 2026:
 *           both formats on phone fields; WhatsApp stays mobile-only)
 *   CNIC    XXXXX-XXXXXXX-X (13 digits)
 *   email   trimmed, lower-cased
 * Blank means "not provided" (null); required-ness stays with DTOs.
 */
export function normalizePkMobile(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (s === '') return null;
  if (!/^\+?[\d\s().-]+$/.test(s)) return null;
  let digits = s.replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = digits.slice(4);
  else if (digits.startsWith('92') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^3\d{9}$/.test(digits)) return null;
  return `0${digits.slice(0, 3)}-${digits.slice(3)}`;
}

/**
 * PK phone: mobile 03XX-XXXXXXX OR landline with area code, e.g.
 * 042-3578123 / 051-1234567 / 021-34567890 / 0992-123456. Canonical
 * form keeps the entered area-code grouping (default 3-digit area).
 * +92 / 0092 prefixes accepted for both.
 */
export function normalizePkPhone(value: unknown): string | null {
  const mobile = normalizePkMobile(value);
  if (mobile) return mobile;
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (s === '' || !/^\+?[\d\s().-]+$/.test(s)) return null;
  let digits = s.replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('92') && digits.length >= 11 && digits.length <= 12) digits = `0${digits.slice(2)}`;
  // Landline: trunk 0, area code (2nd digit 2,4-9; 03 is mobile),
  // 10-11 digits total, subscriber 6-8 digits not starting 0/1.
  if (!/^0[24-9]\d{8,9}$/.test(digits)) return null;
  const dashAt = s.indexOf('-');
  const enteredArea = dashAt > 0 ? s.slice(0, dashAt).replace(/\D/g, '') : '';
  const areaLen = enteredArea.startsWith('0') && !enteredArea.startsWith('0092') && enteredArea.length >= 3 && enteredArea.length <= 4
    ? enteredArea.length : 3;
  const subscriber = digits.slice(areaLen);
  if (subscriber.length < 6 || subscriber.length > 8 || subscriber.startsWith('0')) return null;
  return `${digits.slice(0, areaLen)}-${subscriber}`;
}

export function normalizeCnic(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number' && Number.isInteger(value)) value = String(value);
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (s === '') return null;
  if (!/^[\d\s-]+$/.test(s)) return null;
  const digits = s.replace(/\D/g, '');
  if (!/^\d{13}$/.test(digits)) return null;
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (s === '' || s.length > 254 || !EMAIL_RE.test(s)) return null;
  const tld = s.slice(s.lastIndexOf('.') + 1);
  if (tld.length < 2 || /\d/.test(tld)) return null;
  return s;
}

const isBlank = (value: unknown) =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** CNIC when provided; returns canonical XXXXX-XXXXXXX-X or null. */
export function vCnic(value: unknown, field = 'CNIC'): string | null {
  if (isBlank(value)) return null;
  const normalized = normalizeCnic(value);
  if (!normalized) {
    throw new BadRequestException(`${field} must be 13 digits in the form 35202-1234567-1`);
  }
  return normalized;
}

/** PK mobile when provided; returns canonical 03XX-XXXXXXX or null. */
export function vMobile(value: unknown, field = 'Mobile'): string | null {
  if (isBlank(value)) return null;
  const normalized = normalizePkMobile(value);
  if (!normalized) {
    throw new BadRequestException(`${field} must be a mobile number in the form 0300-1234567`);
  }
  return normalized;
}

/** PK phone when provided: mobile or landline, canonical or null. */
export function vPhone(value: unknown, field = 'Phone'): string | null {
  if (isBlank(value)) return null;
  const normalized = normalizePkPhone(value);
  if (!normalized) {
    throw new BadRequestException(
      `${field} must be a mobile like 0300-1234567 or a landline like 042-3578123`,
    );
  }
  return normalized;
}

/** Email when provided; returns trimmed lower-case or null. */
export function vEmail(value: unknown, field = 'Email'): string | null {
  if (isBlank(value)) return null;
  const normalized = normalizeEmail(value);
  if (!normalized) {
    throw new BadRequestException(`${field} must be a valid email address, e.g. name@example.com`);
  }
  return normalized;
}

type TypedClass = 'mobile' | 'phone' | 'cnic' | 'email';

/** Classify a field name into a typed class, or null when the field is
 *  not mobile/CNIC/email data (channel/kind selectors, search text). */
export function typedClassFor(key: string): TypedClass | null {
  const k = key.toLowerCase().replace(/[_-]/g, '');
  if (k.endsWith('cnic')) return 'cnic';
  if (k.endsWith('mobile') || k.endsWith('whatsapp')) return 'mobile';
  if (k.endsWith('phone')) return 'phone';
  if (k.endsWith('email')) return 'email';
  return null;
}

function typedFieldLabel(key: string): string {
  const label = numericFieldLabel(key);
  return label.replace(/\bCnic\b/g, 'CNIC');
}

/**
 * App-wide typed sweep (owner, 16 Dec 2026): walk a request body,
 * check every mobile/CNIC/email field against its type rule,
 * normalise in place to the canonical form, blank -> null (clear /
 * not provided), and return ALL errors together with format guidance
 * so nothing is partially saved. Query strings are not swept: search
 * filters legitimately hold partial values.
 */
export function validateTypedPayload(payload: unknown): string[] {
  const errors: string[] = [];
  const walk = (node: unknown, context: string, parentKey = '') => {
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `Line ${i + 1} `, parentKey));
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (value !== null && typeof value === 'object') {
        walk(value, context, key);
        continue;
      }
      if (value === undefined) continue;
      const cls = typedClassFor(key);
      if (!cls) continue;
      if (value === null || (typeof value === 'string' && value.trim() === '')) {
        (node as Record<string, unknown>)[key] = null;
        continue;
      }
      const label = `${context}${typedFieldLabel(key)}`;
      try {
        const normalized = cls === 'mobile' ? vMobile(value, label)
          : cls === 'phone' ? vPhone(value, label)
          : cls === 'cnic' ? vCnic(value, label) : vEmail(value, label);
        (node as Record<string, unknown>)[key] = normalized;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `${label} is not valid`);
      }
    }
  };
  walk(payload, '');
  return errors;
}

export function vText(value: unknown, field: string, opts: { required?: boolean; max?: number } = {}): string {
  const s = value === undefined || value === null ? '' : String(value).trim();
  if (!s && opts.required) throw new BadRequestException(`${field} is required`);
  if (opts.max !== undefined && s.length > opts.max) {
    throw new BadRequestException(`${field} cannot be longer than ${opts.max} characters`);
  }
  return s;
}

/** Document dates: valid, and not in the future beyond a one-day clock grace. */
export function vDocDate(value: unknown, field = 'Date') {
  const s = String(value ?? '').trim();
  const d = new Date(s);
  if (!s || Number.isNaN(d.getTime())) throw new BadRequestException(`${field} must be a valid date`);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (d > tomorrow) throw new BadRequestException(`${field} cannot be in the future`);
  return s;
}

/** Human label for a DTO field name: castWeight -> "Cast weight", per_gram_lab -> "Per gram lab". */
export function numericFieldLabel(key: string): string {
  const special: Record<string, string> = {
    impurity: 'Impurity factor', purityfactor: 'Impurity factor', purity_factor: 'Impurity factor', impurityfactor: 'Impurity factor', impurity_factor: 'Impurity factor',
    mul_factor: 'Multiplication factor', mulfactor: 'Multiplication factor',
    multiplicationfactor: 'Multiplication factor', multiplication_factor: 'Multiplication factor',
    div_factor: 'Div factor', divfactor: 'Div factor',
    per_gram_lab: 'Labour per gram', pergramlab: 'Labour per gram', labourpergram: 'Labour per gram',
  };
  if (special[key.toLowerCase()]) return special[key.toLowerCase()];
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

type NumericClass = 'weight' | 'gold' | 'amount' | 'rate' | 'factor' | 'wholeFactor' | 'impurityFactor' | 'divFactor' | 'pct' | 'purity' | 'count' | 'qty' | 'signedGold' | 'signedAmount';

/** Classify a field name into a numeric class, or null when the field is not
 *  a number the guard owns (ids, codes, phones, dates, free text, ambiguous
 *  generic names like `value` stay with their service checks). */
export function numericClassFor(key: string, urlPath = '', parentKey = ''): NumericClass | null {
  const k = key.toLowerCase();
  if (/(^|_)(id|code|sku|phone|mobile|cnic|date|month|year|name|note|reason|status|type|mode|source|reference)$/.test(k)) return null;
  if (k === 'value' || k === 'deductionvalue') return null; // mode-dependent; service-owned
  const inOpenings = urlPath.includes('/openings') || parentKey.toLowerCase() === 'opening';
  if (inOpenings && (k === 'gold')) return 'signedGold';
  if (inOpenings && (k === 'amount')) return 'signedAmount';
  if (k === 'adjustment') return 'signedAmount';
  if (k.endsWith('delta')) return k.includes('gold') ? 'signedGold' : 'signedAmount';
  if (/(percent|percentage)$/.test(k)) return 'pct';
  if (k === 'purity') return 'purity';
  if (k.startsWith('div') && k.includes('factor')) return 'divFactor';
  // Impurity factor: whole number 0..96 (owner, 16 Dec 2026).
  // Multiplication factor: whole number.
  if (k === 'impurity' || k === 'purityfactor' || k === 'purity_factor' ||
      k === 'impurityfactor' || k === 'impurity_factor') return 'impurityFactor';
  if (k === 'mul_factor' || k === 'mulfactor' || k === 'multiplicationfactor' || k === 'multiplication_factor') return 'wholeFactor';
  if (k.includes('factor') || k === 'waste' || k === 'wasteperten' || k === 'waste_per_ten' ||
      k === 'labourrate' || k === 'labour_rate' || k === 'polishrate' || k === 'polish_rate' ||
      k === 'workshopwastagerate' || k === 'workshop_wastage_rate') return 'factor';
  if (/(days|months|pieces|count|limit|offset|page|brancheswanted|qtyup)$/.test(k) || k === 'noofpieces') return 'count';
  if (k === 'qty' || k === 'quantity' || k.endsWith('qty')) return 'qty';
  if (k === 'goldrate' || k === 'conversionrate' || k === 'rate') return 'rate';
  if (k.includes('weight')) return 'weight';
  if (k === 'waive') return 'gold'; // workshop loss settlement is grams
  if (urlPath.includes('/workshop') && k === 'amount') return 'gold'; // settle.amount is grams
  if (
    k === 'gold' || /^gold\d$/.test(k) || k.endsWith('gold') || k === 'goldconvert' ||
    k === 'openinggold' || k === 'countedgold'
  ) return 'gold';
  if (
    /(amount|cash|price|salary|charges|charge|discount|bonus|advance|deduction|labour)$/.test(k) ||
    k === 'per_gram_lab' || k === 'amountconvert' || k === 'convamount' ||
    k === 'pergramlab' || k === 'labourpergram'
  ) return 'amount';
  return null;
}

function checkNumericClass(cls: NumericClass, value: unknown, label: string): string {
  switch (cls) {
    case 'weight': return vWeight(value, label);
    case 'gold': return vGold(value, label);
    case 'amount': return vAmount(value, label);
    case 'rate': return vRate(value, label);
    case 'factor': return vFactor(value, label);
    case 'wholeFactor': return vWholeFactor(value, label);
    case 'impurityFactor': return vImpurityFactor(value, label);
    case 'divFactor': return vWholeFactor(value, label, { positive: true });
    case 'pct': return vDec(value, label, { min: '0', max: '100', maxDecimals: 3 });
    case 'purity': return vDec(value, label, { min: '0', max: '96', maxDecimals: 3 });
    case 'qty': return vDec(value, label, { min: '0', max: String(NUMERIC_LIMITS.count), maxDecimals: 3 });
    case 'count': return String(vInt(value, label, { min: 0, max: NUMERIC_LIMITS.count }));
    case 'signedGold':
      return vDec(value, label, { min: `-${NUMERIC_LIMITS.weight}`, max: NUMERIC_LIMITS.weight, maxDecimals: 3 });
    case 'signedAmount':
      return vDec(value, label, { min: `-${NUMERIC_LIMITS.amount}`, max: NUMERIC_LIMITS.amount, maxDecimals: 0, wholeSuffix: ' (no paisa)' });
  }
}

/**
 * App-wide numeric sweep (owner, 16 Dec 2026): walk a request body/query,
 * check every field whose name marks it numeric against its class rule,
 * normalise comma grouping in place, and return ALL errors together
 * (field + rule) so nothing is partially saved. Required-ness and
 * business cross-checks stay with DTOs/services.
 */
export function validateNumericPayload(payload: unknown, urlPath = ''): string[] {
  const errors: string[] = [];
  const walk = (node: unknown, context: string, parentKey = '') => {
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `Line ${i + 1} `, parentKey));
      return;
    }
    if (!node || typeof node !== 'object') return;
    for (let [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (value !== null && typeof value === 'object') {
        walk(value, context, key);
        continue;
      }
      if (value === undefined || value === null) continue;
      // Leading-dot decimals normalise even on fields the guard does
      // not classify (value/deductionValue), so DTO number-string
      // checks never refuse ".500" anywhere.
      if (typeof value === 'string' && /^-?\.\d+$/.test(value.trim())
        && !/(^|_)(id|code|sku|phone|mobile|cnic|date|name|note|reason|status|type|mode|reference)$/i.test(key)) {
        const t = value.trim();
        (node as Record<string, unknown>)[key] = t.startsWith('-.') ? `-0${t.slice(1)}` : `0${t}`;
        value = (node as Record<string, unknown>)[key];
      }
      const cls = numericClassFor(key, urlPath, parentKey);
      if (!cls) continue;
      // Blank optional numeric (owner bug, 16 Dec 2026: product save
      // "Waste must be a number"): a blank/whitespace string means
      // "not provided" — drop the key so DTO @IsOptional skips it and
      // the service default applies (product waste -> 0, div -> 96),
      // instead of @IsNumberString refusing ''. Required fields then
      // fail as required, by name. JS numbers are stringified for the
      // same DTO checks.
      if (typeof value === 'string' && value.trim() === '') {
        delete (node as Record<string, unknown>)[key];
        continue;
      }
      const label = `${context}${parentKey.toLowerCase() === 'opening' ? `Opening ${key.toLowerCase()}` : numericFieldLabel(key)}`;
      try {
        const normalized = checkNumericClass(cls, value, label);
        (node as Record<string, unknown>)[key] = normalized;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `${label} must be a number`);
      }
    }
  };
  walk(payload, '');
  return errors;
}
