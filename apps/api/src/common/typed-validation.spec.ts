import * as fs from 'fs';
import * as path from 'path';
import {
  normalizeCnic, normalizeEmail, normalizePkMobile, normalizePkPhone,
  typedClassFor, vCnic, vEmail, vMobile, vPhone, validateTypedPayload,
} from './validate';

/** Typed fields (owner, 16 Dec 2026): mobile/CNIC/email fields only
 *  accept that type of data, canonical stored form, format guidance. */
describe('PK mobile normaliser', () => {
  it('accepts local and +92 forms, stores 03XX-XXXXXXX', () => {
    for (const input of [
      '0300-1234567', '03001234567', '0300 1234567', '(0300) 123-4567',
      '+92 300 1234567', '+923001234567', '0092-300-1234567', '923001234567',
      '3001234567',
    ]) {
      expect(normalizePkMobile(input)).toBe('0300-1234567');
    }
  });

  it('refuses letters, landlines, short/long and wrong prefixes', () => {
    for (const input of [
      'call-me', '0300-ABC4567', '042-35781234', '0300-123456',
      '0300-12345678', '0200-1234567', '+1 555 123 4567', '', null, undefined,
    ]) {
      expect(normalizePkMobile(input as any)).toBeNull();
    }
    expect(() => vMobile('12345', 'Mobile')).toThrow(/0300-1234567/);
    expect(vMobile('', 'Mobile')).toBeNull();
    expect(vMobile(undefined, 'Mobile')).toBeNull();
  });
});

describe('PK phone normaliser (mobile or landline)', () => {
  it('accepts mobile and landline forms, stores canonical', () => {
    expect(normalizePkPhone('0300-1234567')).toBe('0300-1234567');
    expect(normalizePkPhone('+92 300 1234567')).toBe('0300-1234567');
    expect(normalizePkPhone('042-3578123')).toBe('042-3578123');
    expect(normalizePkPhone('04235781234')).toBe('042-35781234');
    expect(normalizePkPhone('051-1234567')).toBe('051-1234567');
    expect(normalizePkPhone('021-34567890')).toBe('021-34567890');
    expect(normalizePkPhone('0992-123456')).toBe('0992-123456');
    expect(normalizePkPhone('+92 42 3578123')).toBe('042-3578123');
    expect(normalizePkPhone('0092-51-1234567')).toBe('051-1234567');
    expect(normalizePkPhone('(042) 357-8123')).toBe('042-3578123');
  });

  it('refuses letters, short/long and non-PK numbers with both-format guidance', () => {
    for (const input of ['call-me', '042-123', '042-357812345', '01-1234567',
      '+1 555 123 4567', '3578123', '', null, undefined]) {
      expect(normalizePkPhone(input as any)).toBeNull();
    }
    expect(() => vPhone('123', 'Phone')).toThrow(/mobile like 0300-1234567 or a landline like 042-3578123/);
    expect(vPhone('', 'Phone')).toBeNull();
    // WhatsApp/mobile-only fields still refuse landlines.
    expect(normalizePkMobile('042-3578123')).toBeNull();
  });

  it('migration 0065 normalises phone columns, whatsapp untouched', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '../../../../db/migrations/0065_phone_landline.sql'), 'utf8');
    expect(sql).toContain('gv_normalize_pk_phone');
    for (const col of ["'employees', 'phone'", "'companies', 'phone'", "'branches', 'phone'",
      "'old_gold_purchase_documents', 'seller_phone'", "'trial_requests', 'phone'"]) {
      expect(sql).toContain(col);
    }
    expect(sql).not.toContain("'trial_requests', 'whatsapp'");
    expect(sql).toContain('DELETE FROM typed_validation_flags');
  });
});

describe('CNIC normaliser', () => {
  it('accepts 13 digits plain/dashed/spaced, stores XXXXX-XXXXXXX-X', () => {
    expect(normalizeCnic('3520212345671')).toBe('35202-1234567-1');
    expect(normalizeCnic('35202-1234567-1')).toBe('35202-1234567-1');
    expect(normalizeCnic('35202 1234567 1')).toBe('35202-1234567-1');
  });

  it('refuses wrong length and letters with format guidance', () => {
    expect(normalizeCnic('35202-123456-1')).toBeNull();
    expect(normalizeCnic('35202-12345671-1')).toBeNull();
    expect(normalizeCnic('35202-123456A-1')).toBeNull();
    expect(() => vCnic('123', 'Seller CNIC')).toThrow(/Seller CNIC must be 13 digits in the form 35202-1234567-1/);
    expect(vCnic(null)).toBeNull();
  });
});

describe('email normaliser', () => {
  it('trims and lower-cases valid addresses', () => {
    expect(normalizeEmail('  Name.Surname@Example.COM ')).toBe('name.surname@example.com');
    expect(normalizeEmail('a@b.co')).toBe('a@b.co');
  });

  it('refuses malformed addresses with guidance', () => {
    for (const input of ['not-an-email', 'a@b', 'a@b.c', 'a b@c.com', 'a@@c.com', '@c.com', 'a@c.123']) {
      expect(normalizeEmail(input)).toBeNull();
    }
    expect(() => vEmail('nope', 'Login email')).toThrow(/valid email address, e\.g\. name@example\.com/);
    expect(vEmail('')).toBeNull();
  });
});

describe('typed payload sweep (global guard)', () => {
  it('classifies mobile/CNIC/email field names only', () => {
    expect(typedClassFor('mobile')).toBe('mobile');
    expect(typedClassFor('sellerPhone')).toBe('phone');
    expect(typedClassFor('branch_phone')).toBe('phone');
    expect(typedClassFor('whatsapp')).toBe('mobile');
    expect(typedClassFor('sellerCnic')).toBe('cnic');
    expect(typedClassFor('loginEmail')).toBe('email');
    expect(typedClassFor('branchEmail')).toBe('email');
    expect(typedClassFor('channel')).toBeNull();
    expect(typedClassFor('name')).toBeNull();
    expect(typedClassFor('emailAttempted')).toBeNull();
  });

  it('normalises in place, blank clears to null, nested walk-in included', () => {
    const body: any = {
      mobile: '+92 300 1234567', cnic: '3520212345671', email: ' A@Example.com ',
      phone: '042 3578123', walkIn: { phone: '0321 7654321', cnic: '35202-7654321-2' },
      lines: [{ sellerPhone: '0333-1112223' }],
    };
    expect(validateTypedPayload(body)).toEqual([]);
    expect(body).toEqual({
      mobile: '0300-1234567', cnic: '35202-1234567-1', email: 'a@example.com',
      phone: '042-3578123', walkIn: { phone: '0321-7654321', cnic: '35202-7654321-2' },
      lines: [{ sellerPhone: '0333-1112223' }],
    });
  });

  it('returns all errors together with format guidance', () => {
    const errors = validateTypedPayload({
      mobile: 'abc', cnic: '123', loginEmail: 'nope', name: 'Fine',
    });
    expect(errors).toEqual([
      'Mobile must be a mobile number in the form 0300-1234567',
      'CNIC must be 13 digits in the form 35202-1234567-1',
      'Login email must be a valid email address, e.g. name@example.com',
    ]);
  });
});

describe('migration 0062 shape', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '../../../../db/migrations/0062_typed_contact_validation.sql'), 'utf8');

  it('normalises existing columns and flags invalid instead of dropping', () => {
    expect(sql).toContain('typed_validation_flags');
    expect(sql).toContain('gv_normalize_pk_mobile');
    expect(sql).toContain('gv_normalize_cnic');
    expect(sql).toContain('gv_normalize_email');
    for (const col of ["'parties', 'mobile'", "'parties', 'cnic'", "'employees', 'login_email'",
      "'trial_requests', 'whatsapp'", "'old_gold_purchase_documents', 'seller_cnic'"]) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain('ON CONFLICT DO NOTHING');
  });
});
