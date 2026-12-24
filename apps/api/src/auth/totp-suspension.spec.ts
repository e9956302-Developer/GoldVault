import * as bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AuthService } from './auth.service';
import { totpSuspended } from './totp-suspension';

const saved = process.env.TOTP_SUSPENDED;
afterAll(() => { if (saved === undefined) delete process.env.TOTP_SUSPENDED; else process.env.TOTP_SUSPENDED = saved; });

async function harness(totpSecret: string | null) {
  const hash = await bcrypt.hash('password-1', 4);
  const audit = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  const db = {
    platformQuery: jest.fn(async (sql: string) => {
      const flat = sql.replace(/\s+/g, ' ');
      if (flat.includes('auth_find_employee')) return [{ id: 'emp-1', company_id: 'co-1', branch_id: null, full_name: 'Admin', password_hash: hash, totp_secret: totpSecret, is_active: true, deleted_at: null }];
      if (flat.includes('failed_login_count, locked_until FROM employees')) return [{ failed_login_count: 0, locked_until: null }];
      if (flat.includes('FROM employee_roles')) return [{ name: 'SaaS Admin' }];
      return [];
    }),
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: async (sql: string) => sql.includes('INSERT INTO sessions') ? { rows: [{ id: 'ses-1' }], rowCount: 1 } : { rows: [], rowCount: 1 } })),
  };
  const jwt = { signAsync: jest.fn(async () => 'token') };
  return { svc: new AuthService(db as any, jwt as any, audit as any), audit };
}
const ctx = { ip: null, userAgent: null, deviceToken: null };

describe('totp suspension flag', () => {
  it('defaults suspended; false/0/no/off re-enable', () => {
    expect(totpSuspended({} as any)).toBe(true);
    expect(totpSuspended({ TOTP_SUSPENDED: 'true' } as any)).toBe(true);
    for (const v of ['false', '0', 'no', 'off', ' FALSE ']) expect(totpSuspended({ TOTP_SUSPENDED: v } as any)).toBe(false);
  });
  it('suspended: enrolled admin logs in password-only, secret retained, audit notes suspension', async () => {
    delete process.env.TOTP_SUSPENDED;
    const { svc, audit } = await harness(authenticator.generateSecret());
    const res: any = await svc.login('a@example.com', 'password-1', undefined, ctx);
    expect(res.totpPending).toBe(false); expect(res.totpSuspended).toBe(true); expect(res.user.roles).toEqual(['SaaS Admin']);
    expect((audit.log as jest.Mock).mock.calls[0][1].newValue).toContain('authenticator suspended');
  });
  it('suspended: unenrolled SaaS Admin not forced to setup; setup endpoints blocked', async () => {
    process.env.TOTP_SUSPENDED = 'true';
    const { svc } = await harness(null);
    const res: any = await svc.login('a@example.com', 'password-1', undefined, ctx);
    expect(res.totpPending).toBe(false); expect(res.totpSuspended).toBe(true); expect(res.user.roles).toEqual(['SaaS Admin']);
    await expect(svc.totpEnroll({ employeeId: 'emp-1', companyId: 'co-1' })).rejects.toThrow('temporarily suspended');
  });
  it('re-enabled: enrolled requires code, unenrolled pending setup', async () => {
    process.env.TOTP_SUSPENDED = 'false';
    const a = await harness(authenticator.generateSecret());
    await expect(a.svc.login('a@example.com', 'password-1', undefined, ctx)).rejects.toThrow('TOTP code required');
    const b = await harness(null);
    const res: any = await b.svc.login('a@example.com', 'password-1', undefined, ctx);
    expect(res.totpPending).toBe(true); expect(res.totpSuspended).toBe(false);
  });
});
