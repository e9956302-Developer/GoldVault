// Shared contact-field rules (owner, 16 Dec 2026): where a mobile,
// CNIC or email is expected, only that type of data is allowed, with
// format guidance in the placeholder and error. Mobile auto-formats
// 03XX-XXXXXXX, CNIC XXXXX-XXXXXXX-X; pasted values are cleaned
// (+92 / spaces / dashes) before they enter the field. Phone fields
// accept BOTH mobile and landline (042-XXXXXXX); WhatsApp/mobile
// fields stay mobile-only.
export type ContactKind = 'mobile' | 'phone' | 'cnic' | 'email' | 'recipient';

export const CONTACT_PLACEHOLDER: Record<ContactKind, string> = {
  mobile: '03XX-XXXXXXX',
  phone: '03XX-XXXXXXX or 042-XXXXXXX',
  cnic: 'XXXXX-XXXXXXX-X',
  email: 'name@example.com',
  recipient: '03XX-XXXXXXX or name@example.com',
};

const digits = (v: string) => v.replace(/\D/g, '');

/** Normalise Pakistani mobile digits: +92/92/3… -> 03… (max 11). */
export function mobileDigits(raw: string): string {
  let d = digits(raw);
  if (d.startsWith('0092')) d = d.slice(4);
  else if (d.startsWith('92') && d.length > 10) d = d.slice(2);
  if (d.startsWith('3')) d = `0${d}`;
  return d.slice(0, 11);
}

export function formatMobile(raw: string): string {
  const d = mobileDigits(raw);
  return d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
}

/** Normalise PK phone digits (mobile or landline): +92/92 -> 0… (max 11). */
export function phoneDigits(raw: string): string {
  let d = digits(raw);
  if (d.startsWith('0092')) d = `0${d.slice(4)}`;
  else if (d.startsWith('92') && d.length > 10) d = `0${d.slice(2)}`;
  if (d.startsWith('3')) d = `0${d}`;
  return d.slice(0, 11);
}

export function formatPhone(raw: string): string {
  const d = phoneDigits(raw);
  if (d.startsWith('03')) return d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
  // Landline: keep a typed 4-digit area code (0992-…), else 3-digit.
  const areaLen = /^0\d{3}-/.test(raw.trim()) && !raw.trim().startsWith('0092') ? 4 : 3;
  return d.length > areaLen ? `${d.slice(0, areaLen)}-${d.slice(areaLen)}` : d;
}

/** Canonical phone check mirroring the server: mobile or landline. */
export function isValidPhone(raw: string): boolean {
  const d = phoneDigits(raw);
  if (/^03\d{9}$/.test(d)) return true;
  if (!/^0[24-9]\d{8,9}$/.test(d)) return false;
  const areaLen = /^0\d{3}-/.test(raw.trim()) && !raw.trim().startsWith('0092') ? 4 : 3;
  const subscriber = d.slice(areaLen);
  return subscriber.length >= 6 && subscriber.length <= 8 && !subscriber.startsWith('0');
}

export function formatCnic(raw: string): string {
  const d = digits(raw).slice(0, 13);
  if (d.length > 12) return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
  if (d.length > 5) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return d;
}

/** Clean + format a value as it enters the field (typing or paste). */
export function formatContact(kind: ContactKind, raw: string): string {
  if (kind === 'mobile') return formatMobile(raw);
  if (kind === 'phone') return formatPhone(raw);
  if (kind === 'cnic') return formatCnic(raw);
  if (kind === 'email') return raw.replace(/\s+/g, '');
  // recipient: digits -> mobile format, anything with @/letters -> email
  const t = raw.trim();
  if (t === '') return '';
  return /^\+?[\d\s()-]*$/.test(t) ? formatMobile(t) : t.replace(/\s+/g, '');
}

export interface ContactOptions { label?: string; required?: boolean }

/** Validate a field value. Returns a plain guidance error or null. */
export function validateContact(
  kind: ContactKind,
  raw: string | null | undefined,
  opts: ContactOptions = {},
): string | null {
  const label = opts.label || (kind === 'cnic' ? 'CNIC' : kind === 'email' ? 'Email' : kind === 'phone' ? 'Phone' : 'Mobile');
  const text = String(raw ?? '').trim();
  if (text === '') return opts.required ? `${label} is required.` : null;
  if (kind === 'phone') {
    if (!isValidPhone(text)) {
      return `${label} must be a mobile like 0300-1234567 or a landline like 042-3578123.`;
    }
    return null;
  }
  if (kind === 'mobile' || (kind === 'recipient' && /^\+?[\d\s()-]+$/.test(text))) {
    const d = mobileDigits(text);
    if (!/^03\d{9}$/.test(d)) {
      return `${label} must be 11 digits starting with 03, like 0300-1234567.`;
    }
    return null;
  }
  if (kind === 'cnic') {
    if (!/^\d{13}$/.test(digits(text))) {
      return `${label} must be 13 digits, like 35202-1234567-1.`;
    }
    return null;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text)) {
    return kind === 'recipient'
      ? `${label} must be a mobile like 0300-1234567 or an email like name@example.com.`
      : `${label} must be a valid email address, like name@example.com.`;
  }
  return null;
}

/**
 * Save-time guard: every visible ContactInput error together (revealed,
 * first focused). Empty array = valid. numericFieldErrors() includes
 * these too, so pages already calling it get contact errors in the
 * same list.
 */
export function contactFieldErrors(): string[] {
  if (typeof document === 'undefined') return [];
  const inputs = [...document.querySelectorAll<HTMLInputElement>('input[data-contact-kind]')]
    .filter((el) => !el.readOnly && !el.disabled && el.offsetParent !== null);
  const bad = inputs.filter((el) => el.dataset.contactError);
  if (bad.length === 0) return [];
  for (const el of bad) el.dispatchEvent(new CustomEvent('gv-contact-show'));
  bad[0].focus();
  bad[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
  return [...new Set(bad.map((el) => el.dataset.contactError as string))];
}
