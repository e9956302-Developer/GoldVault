import * as bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AuthService } from './auth.service';

/**
 * Own identity/profile (owner plan 15 Dec 2026): me/profile display
 * fields, edit own name/phone, change password (current verified, other
 * sessions revoked), authenticator reset (password + current code,
 * pending secret, old valid until confirm), lockout counting, audit.
 */

process.env.TOTP_SUSPENDED = 'false'; // reset-flow tests run with authenticator enabled
const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 'ses-1',
  deviceId: null, isPlatform: false, roles: ['Manager'], rights: [],
  modules: [], pages: [], totpPending: false,
};

async function harness(over: any = {}) {
  const passwordHash = await bcrypt.hash('current-pass-1', 4);
  const state = {
    profileRow: {
      id: 'emp-1', full_name: 'Ali Raza', login_email: 'ali@example.com',
      phone: '0300-1234567', designation: null, totp_enrolled: true,
      company_id: 'co-1', company_name: 'Gujrat Jewellers', company_code: 'GJ',
      branch_id: 'br-1', branch_name: 'Main Branch', branch_code: 'MB-001',
      ...over.profileRow,
    },
    credRow: {
      id: 'emp-1', company_id: 'co-1', branch_id: 'br-1',
      login_email: 'ali@example.com', password_hash: passwordHash,
      totp_secret: over.totpSecret ?? null,
      failed_login_count: over.failed ?? 0, locked_until: over.lockedUntil ?? null,
    },
    pendingRow: over.pendingRow ?? {
      pending_totp_secret: null, pending_totp_expires_at: null,
      pending_totp_attempts: 0, totp_secret: null,
    },
    recoveryRows: over.recoveryRows ?? [],
  };
  const platformCalls: { sql: string; params: any[] }[] = [];
  const clientCalls: { sql: string; params: any[] }[] = [];
  const db = {
    platformQuery: jest.fn(async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      platformCalls.push({ sql: flat, params });
      if (flat.includes('company_name')) return [state.profileRow];
      if (flat.includes('password_hash')) return [state.credRow];
      if (flat.includes('pending_totp_secret, pending_totp_expires_at')) return [state.pendingRow];
      if (flat.includes('SELECT totp_secret FROM employees')) {
        return [{ totp_secret: over.existingTotp ?? state.credRow.totp_secret }];
      }
      if (flat.includes('FROM totp_recovery_codes')) return state.recoveryRows;
      return [];
    }),
    withTenant: jest.fn(async (_c: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        clientCalls.push({ sql: flat, params });
        if (flat.includes('SELECT full_name, phone')) {
          return { rows: [{ full_name: 'Ali Raza', phone: '0300-1234567' }], rowCount: 1 };
        }
        if (flat.includes('UPDATE sessions SET revoked_at')) return { rows: [], rowCount: 2 };
        return { rows: [], rowCount: 1 };
      },
    })),
  };
  const audit = {
    log: jest.fn(async () => undefined),
    logDiff: jest.fn(async () => undefined),
  };
  const svc = new AuthService(db as any, {} as any, audit as any);
  return { svc, db, audit, platformCalls, clientCalls, state };
}

describe('me / profile identity', () => {
  it('me carries name, designation from roles, company and branch', async () => {
    const { svc } = await harness();
    const me: any = await svc.me(user);
    expect(me.name).toBe('Ali Raza');
    expect(me.fullName).toBe('Ali Raza');
    expect(me.designation).toBe('Manager'); // no HR designation -> roles
    expect(me.email).toBe('ali@example.com');
    expect(me.company).toEqual({ id: 'co-1', name: 'Gujrat Jewellers', code: 'GJ' });
    expect(me.branch).toEqual({ id: 'br-1', name: 'Main Branch', code: 'MB-001' });
    expect(me.totpEnrolled).toBe(true);
    expect(me.roles).toEqual(['Manager']); // guard fields preserved
  });

  it('HR designation wins over role names', async () => {
    const { svc } = await harness({ profileRow: { designation: 'Senior Salesman' } });
    const profile = await svc.myProfile(user);
    expect(profile.designation).toBe('Senior Salesman');
  });
});

describe('edit own profile', () => {
  it('updates name/phone scoped to self and audit-diffs', async () => {
    const { svc, audit, clientCalls } = await harness();
    await svc.updateProfile(user, { name: 'Ali Raza Khan', phone: '' });
    const upd = clientCalls.find((c) => c.sql.startsWith('UPDATE employees SET full_name'))!;
    expect(upd.params).toEqual(['Ali Raza Khan', null, 'light', 'emp-1', 'co-1']);
    expect(audit.logDiff).toHaveBeenCalled();
  });

  it('rejects short name, bad phone and empty update', async () => {
    const { svc } = await harness();
    await expect(svc.updateProfile(user, { name: 'A' })).rejects.toThrow('between 2 and 120');
    await expect(svc.updateProfile(user, { phone: 'call-me' })).rejects.toThrow('0300-1234567');
    await expect(svc.updateProfile(user, {})).rejects.toThrow('Nothing to update');
  });
});

describe('change password', () => {
  it('verifies current, revokes other sessions, audits the fact only', async () => {
    const { svc, audit, clientCalls } = await harness();
    const res = await svc.changePassword(user, {
      currentPassword: 'current-pass-1', newPassword: 'new-pass-123', confirmPassword: 'new-pass-123',
    });
    expect(res).toEqual({ ok: true, revokedSessions: 2 });
    const revoke = clientCalls.find((c) => c.sql.includes('UPDATE sessions SET revoked_at'))!;
    expect(revoke.sql).toContain('id <> $2');
    expect(revoke.params).toEqual(['emp-1', 'ses-1']);
    const entry = (audit.log as jest.Mock).mock.calls[0][1];
    expect(entry.action).toBe('change_password');
    expect(JSON.stringify(entry)).not.toContain('new-pass-123');
  });

  it('wrong current password counts toward lockout and changes nothing', async () => {
    const { svc, platformCalls, clientCalls } = await harness({ failed: 3 });
    await expect(svc.changePassword(user, {
      currentPassword: 'wrong-pass', newPassword: 'new-pass-123',
    })).rejects.toThrow('Current password is incorrect');
    const inc = platformCalls.find((c) => c.sql.includes('failed_login_count = $2'))!;
    expect(inc.params).toEqual(['emp-1', 4]);
    expect(clientCalls).toHaveLength(0);
  });

  it('tenth failure locks for 30 minutes; locked account refused up front', async () => {
    const { svc, platformCalls } = await harness({ failed: 9 });
    await expect(svc.changePassword(user, {
      currentPassword: 'wrong-pass', newPassword: 'new-pass-123',
    })).rejects.toThrow('Current password is incorrect');
    expect(platformCalls.some((c) => c.sql.includes("locked_until = now() + interval '30 minutes'"))).toBe(true);

    const locked = await harness({ lockedUntil: new Date(Date.now() + 20 * 60000).toISOString() });
    await expect(locked.svc.changePassword(user, {
      currentPassword: 'current-pass-1', newPassword: 'new-pass-123',
    })).rejects.toThrow('temporarily locked');
  });

  it('rejects short, mismatched and same-as-current new passwords', async () => {
    const { svc } = await harness();
    await expect(svc.changePassword(user, {
      currentPassword: 'current-pass-1', newPassword: 'short',
    })).rejects.toThrow('at least 8');
    await expect(svc.changePassword(user, {
      currentPassword: 'current-pass-1', newPassword: 'new-pass-123', confirmPassword: 'other-pass-1',
    })).rejects.toThrow('do not match');
    await expect(svc.changePassword(user, {
      currentPassword: 'current-pass-1', newPassword: 'current-pass-1',
    })).rejects.toThrow('different from the current');
  });
});

describe('authenticator reset', () => {
  it('start verifies password + current code and only holds a pending secret', async () => {
    const oldSecret = authenticator.generateSecret();
    const { svc, platformCalls } = await harness({ totpSecret: oldSecret });
    const res = await svc.totpResetStart(user, {
      currentPassword: 'current-pass-1',
      totpCode: authenticator.generate(oldSecret),
    });
    expect(res.secret).toBeTruthy();
    expect(res.secret).not.toBe(oldSecret);
    expect(res.otpauthUrl).toContain('GoldVault');
    expect(res.totpEnrolled).toBe(true);
    const upd = platformCalls.find((c) => c.sql.includes('pending_totp_secret = $1'))!;
    expect(upd.sql).not.toContain('SET totp_secret');
    expect(upd.params[0]).toBe(res.secret);
  });

  it('start refuses wrong password and wrong current code (counted)', async () => {
    const oldSecret = authenticator.generateSecret();
    const { svc, platformCalls } = await harness({ totpSecret: oldSecret, failed: 0 });
    await expect(svc.totpResetStart(user, {
      currentPassword: 'wrong-pass', totpCode: authenticator.generate(oldSecret),
    })).rejects.toThrow('Current password is incorrect');
    await expect(svc.totpResetStart(user, {
      currentPassword: 'current-pass-1', totpCode: '000000',
    })).rejects.toThrow('Invalid authenticator code');
    expect(platformCalls.some((c) => c.sql.includes('pending_totp_secret = $1'))).toBe(false);
  });

  it('start without enrollment needs password only', async () => {
    const { svc } = await harness({ totpSecret: null });
    const res = await svc.totpResetStart(user, { currentPassword: 'current-pass-1' });
    expect(res.totpEnrolled).toBe(false);
    expect(res.secret).toBeTruthy();
  });

  it('confirm swaps secret, regenerates 10 recovery codes, audits totp_reset', async () => {
    const pending = authenticator.generateSecret();
    const { svc, audit, clientCalls } = await harness({
      pendingRow: {
        pending_totp_secret: pending,
        pending_totp_expires_at: new Date(Date.now() + 5 * 60000).toISOString(),
        pending_totp_attempts: 0, totp_secret: authenticator.generateSecret(),
      },
    });
    const res = await svc.totpResetConfirm(user, {
      secret: pending, code: authenticator.generate(pending),
    });
    expect(res.ok).toBe(true);
    expect(res.codes).toHaveLength(10);
    expect(res.recoveryCodes).toEqual(res.codes);
    expect(clientCalls.some((c) => c.sql.includes('SET totp_secret = pending_totp_secret'))).toBe(true);
    expect(clientCalls.filter((c) => c.sql.includes('INSERT INTO totp_recovery_codes'))).toHaveLength(10);
    expect((audit.log as jest.Mock).mock.calls[0][1].action).toBe('totp_reset');
  });

  it('wrong confirm code keeps old authenticator; 5th discards pending', async () => {
    const pending = authenticator.generateSecret();
    const mk = (attempts: number) => harness({
      pendingRow: {
        pending_totp_secret: pending,
        pending_totp_expires_at: new Date(Date.now() + 5 * 60000).toISOString(),
        pending_totp_attempts: attempts, totp_secret: 'OLDSECRET',
      },
    });
    const a = await mk(0);
    await expect(a.svc.totpResetConfirm(user, { secret: pending, code: '000000' }))
      .rejects.toThrow('authenticator not changed');
    expect(a.clientCalls).toHaveLength(0);
    const b = await mk(4);
    await expect(b.svc.totpResetConfirm(user, { secret: pending, code: '000000' }))
      .rejects.toThrow('Too many incorrect codes');
    expect(b.platformCalls.some((c) => c.sql.includes('pending_totp_secret = NULL'))).toBe(true);
  });

  it('expired pending setup is refused and cleared', async () => {
    const pending = authenticator.generateSecret();
    const { svc, platformCalls } = await harness({
      pendingRow: {
        pending_totp_secret: pending,
        pending_totp_expires_at: new Date(Date.now() - 60000).toISOString(),
        pending_totp_attempts: 0, totp_secret: 'OLDSECRET',
      },
    });
    await expect(svc.totpResetConfirm(user, {
      secret: pending, code: authenticator.generate(pending),
    })).rejects.toThrow('expired');
    expect(platformCalls.some((c) => c.sql.includes('pending_totp_secret = NULL'))).toBe(true);
  });

  it('bare enroll/confirm cannot replace an existing authenticator', async () => {
    const { svc } = await harness({ existingTotp: authenticator.generateSecret() });
    await expect(svc.totpEnroll(user)).rejects.toThrow('Reset Authentication');
    const secret = authenticator.generateSecret();
    await expect(svc.totpConfirm(user, secret, authenticator.generate(secret)))
      .rejects.toThrow('Reset Authentication');
  });
});

describe('logout audit', () => {
  it('revokes the session and audit-logs logout', async () => {
    const { svc, audit, clientCalls } = await harness();
    await expect(svc.logout(user)).resolves.toEqual({ ok: true });
    expect(clientCalls[0].sql).toContain('UPDATE sessions SET revoked_at');
    expect((audit.log as jest.Mock).mock.calls[0][1].action).toBe('logout');
  });
});

describe('light/dark mode preference (owner, 16 Dec 2026)', () => {
  it('me defaults uiMode to light and carries dark when saved', async () => {
    const { svc } = await harness();
    expect((await svc.me(user)).uiMode).toBe('light');
    const dark = await harness({ profileRow: { ui_mode: 'dark' } });
    expect((await dark.svc.me(user)).uiMode).toBe('dark');
  });

  it('updateProfile saves uiMode alone, scoped to own employee+company, audit-logged', async () => {
    const { svc, clientCalls, audit } = await harness();
    await svc.updateProfile(user, { uiMode: 'dark' });
    const upd = clientCalls.find((c) => c.sql.includes('UPDATE employees SET'));
    expect(upd?.params).toEqual(['Ali Raza', '0300-1234567', 'dark', 'emp-1', 'co-1']);
    expect((audit.logDiff as jest.Mock).mock.calls[0][4]).toContain('ui_mode');
  });

  it('rejects any mode other than light/dark and saves nothing', async () => {
    const { svc, clientCalls } = await harness();
    await expect(svc.updateProfile(user, { uiMode: 'midnight' })).rejects.toThrow("Mode must be 'light' or 'dark'");
    expect(clientCalls).toHaveLength(0);
  });
});
