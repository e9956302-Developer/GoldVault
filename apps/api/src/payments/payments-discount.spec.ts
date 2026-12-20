import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readFileSync } from 'fs';
import { join } from 'path';
import { PaymentsService } from './payments.service';
import { RecordPaymentDto, SubmitPaymentDto } from './payments.controller';
import { validateNumericPayload } from '../common/validate';

/**
 * SaaS Admin Payments — locked Amount + Discount (owner, 20 Dec 2026;
 * plan goldvault-shortcut-audit-payments-plan.md, Payments section).
 *
 * Amount is locked to the invoice outstanding (package/invoice amount
 * + adjustment − already paid) and derived on the server from the
 * locked invoice row. Discount is whole rupees 0..Amount; payable =
 * Amount − Discount is stored as the payment amount, the discount on
 * the payment row (migration 0073), and settlement credits
 * payable + discount so the invoice closes in full — including a
 * full discount (payable 0), which still extends the period.
 * Scripted fake DB: no Postgres in the sandbox, so SQL shape and the
 * exact parameters are pinned here.
 */

const platform: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};
const tenant: any = { ...platform, companyId: 'co-1', isPlatform: false, roles: ['Owner'] };

const INVOICE = {
  id: 'inv-1', company_id: 'co-1', company_subscription_id: 'cs-1',
  branch_subscription_id: 'bs-1', invoice_no: 'INV-1001', plan_name: 'Basic',
  duration_months: 1, amount: '2500.00', adjustment: '0.00',
  paid_amount: '0.00', status: 'unpaid',
};

function fakePayments(invoiceOverrides: Record<string, any> = {}) {
  const invoice = { ...INVOICE, ...invoiceOverrides };
  const calls: { sql: string; params: any[] }[] = [];
  const audit = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  const notifications = { notify: jest.fn(async () => []), emit: jest.fn(async () => undefined) };

  const query = async (sqlRaw: string, params: any[] = []) => {
    const sql = sqlRaw.replace(/\s+/g, ' ');
    calls.push({ sql, params });
    if (sql.includes('FROM subscription_invoices WHERE id = $1') && sql.includes('FOR UPDATE')) {
      return { rows: [invoice] };
    }
    if (sql.includes('FROM branch_subscriptions') && sql.includes('FOR UPDATE')) {
      return { rows: [{ id: 'bs-1', branch_id: 'br-1', current_period_end: '2026-12-31' }] };
    }
    if (sql.startsWith('INSERT INTO subscription_payments') && sql.includes('VALUES')) {
      // Echo the row the way Postgres would: amount=payable, discount.
      return {
        rows: [{
          id: 'pay-1', invoice_id: params[0], company_id: params[1],
          amount: params[2], discount: params[3], method: params[4], status: 'verified',
        }],
      };
    }
    if (sql.startsWith('INSERT INTO subscription_payments') && sql.includes('SELECT')) {
      return { rows: [{ id: 'pay-rev', amount: '-2000.00', discount: '-500.00', is_reversal: true }] };
    }
    if (sql.includes('FROM subscription_payments WHERE id = $1') && sql.includes('FOR UPDATE')) {
      return {
        rows: [{
          id: 'pay-1', invoice_id: 'inv-1', company_id: 'co-1', amount: '2000.00',
          discount: '500.00', method: 'bank_transfer', status: 'verified', is_reversal: false,
        }],
      };
    }
    if (sql.includes('FROM subscription_payments WHERE reverses_payment_id')) return { rows: [] };
    if (sql.startsWith('UPDATE subscription_invoices')) {
      // Settlement arithmetic itself is SQL; the fake reports the
      // outcome the credit parameter implies for these fixtures.
      const credit = Number(params[1]);
      const paid = Number(invoice.paid_amount) + credit;
      const due = Number(invoice.amount) + Number(invoice.adjustment);
      return {
        rows: [{
          ...invoice, paid_amount: paid.toFixed(2),
          status: paid >= due ? 'paid' : paid > 0 ? 'part_paid' : 'unpaid',
        }],
      };
    }
    if (sql.startsWith('UPDATE branch_subscriptions')) {
      return { rows: [{ new_end: '2027-01-31' }] };
    }
    return { rows: [] };
  };

  const db = {
    withTransaction: jest.fn(async (fn: any) => fn({ query })),
    withTenant: jest.fn(async (_id: string, fn: any) => fn({ query })),
    platformQuery: jest.fn(async () => []),
  };
  const svc = new PaymentsService(db as any, audit as any, notifications as any);
  return { svc, calls, audit, notifications, invoice };
}

const insertCall = (calls: { sql: string; params: any[] }[]) =>
  calls.find((c) => c.sql.startsWith('INSERT INTO subscription_payments'));
const settleCall = (calls: { sql: string; params: any[] }[]) =>
  calls.find((c) => c.sql.startsWith('UPDATE subscription_invoices'));

describe('SaaS Admin record payment — locked Amount + Discount', () => {
  it('derives Amount from the invoice, stores payable + discount, settles in full, audits all three figures', async () => {
    const { svc, calls, audit } = fakePayments();
    const res: any = await svc.recordPayment(platform, {
      invoiceId: 'inv-1', discount: '500', method: 'bank_transfer',
    });
    expect(res.amount).toBe('2500');
    expect(res.discount).toBe('500');
    expect(res.payable).toBe('2000');
    const ins = insertCall(calls)!;
    expect(ins.sql).toContain('amount, discount');
    expect(ins.params[2]).toBe('2000'); // payable is the cash amount
    expect(ins.params[3]).toBe('500');
    // Settlement credits payable + discount = locked Amount.
    expect(settleCall(calls)!.params[1]).toBe('2500.00');
    expect(res.invoice.status).toBe('paid');
    expect(res.extended).toBe(true);
    expect(res.newPeriodEnd).toBe('2027-01-31');
    const auditText = audit.log.mock.calls.map((c: any) => c[1].newValue).join(' ');
    expect(auditText).toContain('Amount Rs 2,500');
    expect(auditText).toContain('Discount Rs 500');
    expect(auditText).toContain('Payable Rs 2,000');
  });

  it('no discount: payable = Amount, discount stored as 0', async () => {
    const { svc, calls } = fakePayments();
    const res: any = await svc.recordPayment(platform, { invoiceId: 'inv-1', method: 'cash' });
    expect(res).toMatchObject({ amount: '2500', discount: '0', payable: '2500' });
    expect(insertCall(calls)!.params.slice(2, 4)).toEqual(['2500', '0']);
  });

  it('Amount is the outstanding balance: part-paid invoice locks to the remainder', async () => {
    const { svc } = fakePayments({ paid_amount: '1000.00', status: 'part_paid' });
    const res: any = await svc.recordPayment(platform, {
      invoiceId: 'inv-1', discount: 250, method: 'cash',
    });
    expect(res).toMatchObject({ amount: '1500', discount: '250', payable: '1250' });
    expect(res.invoice.status).toBe('paid');
  });

  it('full discount (payable 0) still settles and extends the period', async () => {
    const { svc, calls } = fakePayments();
    const res: any = await svc.recordPayment(platform, {
      invoiceId: 'inv-1', discount: '2500', method: 'other',
    });
    expect(res.payable).toBe('0');
    expect(settleCall(calls)!.params[1]).toBe('2500.00');
    expect(res.invoice.status).toBe('paid');
    expect(res.extended).toBe(true);
    expect(res.newPeriodEnd).toBe('2027-01-31');
  });

  it('discount above Amount is refused and nothing is inserted', async () => {
    const { svc, calls } = fakePayments();
    await expect(svc.recordPayment(platform, {
      invoiceId: 'inv-1', discount: '2501', method: 'cash',
    })).rejects.toThrow('Discount cannot be more than the Amount (Rs 2,500)');
    expect(insertCall(calls)).toBeUndefined();
  });

  it('discount must be whole rupees, never negative or text', async () => {
    const { svc } = fakePayments();
    await expect(svc.recordPayment(platform, { invoiceId: 'inv-1', discount: '10.50', method: 'cash' }))
      .rejects.toThrow('Discount must be a whole number (no paisa)');
    await expect(svc.recordPayment(platform, { invoiceId: 'inv-1', discount: '-5', method: 'cash' }))
      .rejects.toThrow('Discount cannot be less than 0');
    await expect(svc.recordPayment(platform, { invoiceId: 'inv-1', discount: 'abc', method: 'cash' }))
      .rejects.toThrow('Discount must be a number');
  });

  it('a client amount differing from the locked Amount is refused; the exact Amount is accepted', async () => {
    const { svc, calls } = fakePayments();
    await expect(svc.recordPayment(platform, {
      invoiceId: 'inv-1', amount: '2000', discount: '500', method: 'cash',
    })).rejects.toThrow('Amount is locked to the invoice amount (Rs 2,500) and cannot be changed');
    expect(insertCall(calls)).toBeUndefined();
    const ok: any = await svc.recordPayment(platform, {
      invoiceId: 'inv-1', amount: '2500.00', discount: '500', method: 'cash',
    });
    expect(ok.payable).toBe('2000');
  });

  it('already-paid and void invoices refuse another payment', async () => {
    const paid = fakePayments({ paid_amount: '2500.00', status: 'paid' });
    await expect(paid.svc.recordPayment(platform, { invoiceId: 'inv-1', method: 'cash' }))
      .rejects.toBeInstanceOf(ConflictException);
    const voided = fakePayments({ status: 'void' });
    await expect(voided.svc.recordPayment(platform, { invoiceId: 'inv-1', method: 'cash' }))
      .rejects.toThrow('void');
  });

  it('platform only', async () => {
    const { svc } = fakePayments();
    await expect(svc.recordPayment(tenant, { invoiceId: 'inv-1', method: 'cash' }))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('reversal of a discounted payment', () => {
  it('negates amount AND discount and debits payable + discount from the invoice', async () => {
    const { svc, calls } = fakePayments({ paid_amount: '2500.00', status: 'paid' });
    await svc.reversePayment(platform, 'pay-1', 'recorded in error');
    const ins = insertCall(calls)!;
    expect(ins.sql).toContain('-amount, -discount');
    expect(settleCall(calls)!.params[1]).toBe('-2500.00');
  });
});

describe('false "Amount must be a number" regression', () => {
  it('guard-normalised string amounts pass the DTOs (guard runs before the pipe)', async () => {
    // Exactly what the wire + numeric guard produce: numbers in,
    // canonical strings out, then the ValidationPipe sees strings.
    const body: any = {
      invoiceId: '3f202062-f746-464c-97fb-5379b5ccbd55',
      amount: 2500, discount: 500, method: 'bank_transfer',
    };
    expect(validateNumericPayload(body, '/api/admin/payments')).toEqual([]);
    expect(body.amount).toBe('2500');
    expect(body.discount).toBe('500');
    const dto = plainToInstance(RecordPaymentDto, body);
    expect(await validate(dto)).toEqual([]);

    const submitBody: any = {
      invoiceId: '3f202062-f746-464c-97fb-5379b5ccbd55', amount: 2500, method: 'cash',
    };
    expect(validateNumericPayload(submitBody, '/api/company/payments')).toEqual([]);
    expect(await validate(plainToInstance(SubmitPaymentDto, submitBody))).toEqual([]);
  });

  it('genuinely non-numeric amounts still fail with a clear field error', async () => {
    const body: any = { invoiceId: 'x', amount: 'abc', method: 'cash' };
    expect(validateNumericPayload(body, '/api/admin/payments')).toEqual(['Amount must be a number']);
    const errors = await validate(plainToInstance(RecordPaymentDto, {
      invoiceId: '3f202062-f746-464c-97fb-5379b5ccbd55', discount: 'abc', method: 'cash',
    }));
    expect(errors.map((e) => e.property)).toContain('discount');
    await expect(fakePayments().svc.recordPayment(platform, {
      invoiceId: 'inv-1', amount: 'abc', method: 'cash',
    })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('migration 0073', () => {
  it('adds the discount column with whole-rupee and sign constraints, idempotently', () => {
    const sql = readFileSync(
      join(__dirname, '../../../../db/migrations/0073_subscription_payment_discount.sql'), 'utf8',
    );
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS discount numeric(18,2) NOT NULL DEFAULT 0');
    expect(sql).toContain('CHECK (discount = trunc(discount))');
    expect(sql).toContain('CHECK (discount >= 0 OR is_reversal)');
  });
});
