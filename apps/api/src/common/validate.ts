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
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

export function vDec(
  value: unknown,
  field: string,
  opts: { min?: string; max?: string; minExclusive?: boolean; required?: boolean } = {},
): string {
  if (value === undefined || value === null || value === '') {
    if (opts.required) throw new BadRequestException(`${field} is required`);
    return '0';
  }
  const s = String(value).trim();
  if (!DECIMAL_RE.test(s)) throw new BadRequestException(`${field} must be a number`);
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

export function vInt(
  value: unknown,
  field: string,
  opts: { min?: number; max?: number; required?: boolean } = {},
): number {
  if (value === undefined || value === null || value === '') {
    if (opts.required) throw new BadRequestException(`${field} is required`);
    return 0;
  }
  const n = Number(value);
  if (!Number.isInteger(n)) throw new BadRequestException(`${field} must be a whole number`);
  if (opts.min !== undefined && n < opts.min) throw new BadRequestException(`${field} cannot be less than ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw new BadRequestException(`${field} cannot be more than ${opts.max}`);
  return n;
}

/** CNIC when provided: 13 digits, or the dashed #####-#######-# form. */
export function vCnic(value: unknown, field = 'CNIC') {
  if (value === undefined || value === null || String(value).trim() === '') return;
  const s = String(value).trim();
  if (!/^\d{13}$/.test(s) && !/^\d{5}-\d{7}-\d$/.test(s)) {
    throw new BadRequestException(`${field} must be 13 digits or in the form 35202-1234567-1`);
  }
}

/** Mobile/phone when provided: optional leading +, 10–15 digits (spaces and dashes ignored). */
export function vMobile(value: unknown, field = 'Mobile') {
  if (value === undefined || value === null || String(value).trim() === '') return;
  const digits = String(value).replace(/[\s-]/g, '');
  if (!/^\+?\d{10,15}$/.test(digits)) {
    throw new BadRequestException(`${field} must be 10 to 15 digits`);
  }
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
