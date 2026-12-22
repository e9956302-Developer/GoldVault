process.env.TOTP_SUSPENDED = 'false'; // reset tests run with authenticator enabled
import { AdminLifecycleService } from './admin-lifecycle.service';

/**
 * Owner Accounts page, Batch 1 API (plan 11 Dec 2026): last-active-Owner
 * guard rail, create additional Owner, suspend revokes sessions, email
 * conflict, non-platform refusal — against a scripted fake client.
 */

const actor: any = {
  employeeId: 'admin-1', companyId: 'platform-co', branchId: null,
  sessionId: 's1', deviceId: null, isPlatform: true, roles: ['SaaS Admin'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function makeService(opts: {
  otherActiveOwners?: number;
  emailTaken?: boolean;
  ownerActive?: boolean;
  ownerDeleted?: boolean;
} = {}) {
  const writes: { sql: string; params: any[] }[] = [];
  const ownerRow = {
    id: 'owner-1', full_name: 'Ali Owner', login_email: 'ali@test.pk',
    is_active: opts.ownerActive ?? true, created_at: new Date(),
    deleted_at: opts.ownerDeleted ? new Date() : null,
    deleted_by: null, delete_reason: opts.ownerDeleted ? 'left' : null,
    last_login_at: null, totp_enrolled: true,
    company_id: 'co-1', company_name: 'Test Jewellers',
  };
  const client: any = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      const q = sql.replace(/\s+/g, ' ');
      if (q.includes("r.name = 'Owner'") && q.includes('WHERE e.id = $1')) {
        return { rows: [ownerRow] };
      }
      if (q.includes('COUNT(*)::int AS n FROM employees')) {
        return { rows: [{ n: opts.otherActiveOwners ?? 1 }] };
      }
      if (q.includes('FROM companies WHERE id = $1 AND deleted_at IS NULL')) {
        return { rows: [{ id: 'co-1', name: 'Test Jewellers' }] };
      }
      if (q.includes('FROM branches WHERE company_id')) return { rows: [{ id: 'branch-1' }] };
      if (q.includes('INSERT INTO employees')) { writes.push({ sql: q, params }); return { rows: [{ id: 'owner-new' }] }; }
      if (q.includes("FROM roles WHERE company_id = $1 AND name = 'Owner'")) return { rows: [{ id: 'role-owner' }] };
      if (q.includes('UPDATE sessions SET revoked_at')) {
        writes.push({ sql: q, params });
        return { rows: [{ id: 'sess-1' }, { id: 'sess-2' }], rowCount: 2 };
      }
      writes.push({ sql: q, params });
      return { rows: [], rowCount: 1 };
    }),
  };
  const db: any = {
    withTransaction: async (work: any) => work(client),
    platformQuery: async (sql: string) => {
      if (sql.includes('lower(login_email)')) return opts.emailTaken ? [{ id: 'someone' }] : [];
      return [];
    },
  };
  const audit: any = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  const notifications: any = {
    notify: jest.fn(async () => [{ id: 'note-1' }]),
    emit: jest.fn(async () => undefined),
  };
  const service = new AdminLifecycleService(db, audit, notifications);
  return { service, writes, audit, notifications };
}

describe('Owner accounts guard rail', () => {
  it('refuses suspending the last active Owner', async () => {
    const { service, writes } = makeService({ otherActiveOwners: 0 });
    await expect(service.suspendOwnerAccount(actor, 'owner-1', {}))
      .rejects.toThrow(/last active Owner account of Test Jewellers — it cannot be suspended/);
    expect(writes.some((w) => w.sql.includes('SET is_active = false'))).toBe(false);
  });

  it('refuses deleting the last active Owner', async () => {
    const { service, writes } = makeService({ otherActiveOwners: 0 });
    await expect(service.deleteOwnerAccount(actor, 'owner-1', { reason: 'left' }))
      .rejects.toThrow(/cannot be deleted/);
    expect(writes.some((w) => w.sql.includes('SET deleted_at = now()'))).toBe(false);
  });

  it('allows deleting an already-suspended sole Owner', async () => {
    const { service } = makeService({ otherActiveOwners: 0, ownerActive: false });
    await expect(service.deleteOwnerAccount(actor, 'owner-1', { reason: 'left' }))
      .resolves.toMatchObject({ ok: true });
  });

  it('delete requires a reason', async () => {
    const { service } = makeService({});
    await expect(service.deleteOwnerAccount(actor, 'owner-1', { reason: '  ' }))
      .rejects.toThrow(/reason is required/);
  });
});

describe('Owner accounts create / suspend', () => {
  it('creates an additional Owner and returns the temporary password once', async () => {
    const { service, writes, notifications } = makeService({});
    const res = await service.createOwnerAccount(actor, 'co-1', {
      name: 'Second Owner', email: 'Second@Test.pk',
    });
    expect(res).toMatchObject({ id: 'owner-new', email: 'second@test.pk', companyName: 'Test Jewellers' });
    expect(res.temporaryPassword.length).toBeGreaterThanOrEqual(8);
    expect(writes.some((w) => w.sql.includes('INSERT INTO employee_roles'))).toBe(true);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(), 'owner_account_created',
      expect.objectContaining({ excludeEmployeeId: 'owner-new' }));
  });

  it('email conflict is refused with the existing message', async () => {
    const { service } = makeService({ emailTaken: true });
    await expect(service.createOwnerAccount(actor, 'co-1', {
      name: 'Second Owner', email: 'taken@test.pk',
    })).rejects.toThrow('A login account with this email already exists.');
  });

  it('suspend deactivates and revokes every live session', async () => {
    const { service, writes } = makeService({ otherActiveOwners: 1 });
    const res = await service.suspendOwnerAccount(actor, 'owner-1', { reason: 'dispute' });
    expect(res).toMatchObject({ ok: true, isActive: false, sessionsRevoked: 2 });
    expect(writes.some((w) => w.sql.includes('SET is_active = false'))).toBe(true);
    expect(writes.some((w) => w.sql.includes('UPDATE sessions SET revoked_at'))).toBe(true);
  });

  it('reset password returns a temporary password and leaves TOTP alone', async () => {
    const { service, writes } = makeService({});
    const res = await service.resetOwnerAccountPassword(actor, 'owner-1');
    expect(res.temporaryPassword.length).toBeGreaterThanOrEqual(8);
    expect(writes.some((w) => w.sql.includes('SET password_hash'))).toBe(true);
    expect(writes.some((w) => w.sql.includes('totp_secret'))).toBe(false);
  });

  it('reset authenticator clears TOTP and recovery codes only', async () => {
    const { service, writes } = makeService({});
    const res = await service.resetOwnerAccountAuthenticator(actor, 'owner-1');
    expect(res).toMatchObject({ ok: true, totpReset: true });
    expect(writes.some((w) => w.sql.includes('SET totp_secret = NULL'))).toBe(true);
    expect(writes.some((w) => w.sql.includes('password_hash'))).toBe(false);
  });
});

describe('Owner accounts platform gate', () => {
  const outsider = { ...actor, isPlatform: false };
  it('non-platform actors are refused everywhere', async () => {
    const { service } = makeService({});
    await expect(service.listOwnerAccounts(outsider)).rejects.toThrow('SaaS admin only');
    await expect(service.createOwnerAccount(outsider, 'co-1', { name: 'X', email: 'x@test.pk' }))
      .rejects.toThrow('SaaS admin only');
    await expect(service.suspendOwnerAccount(outsider, 'owner-1', {})).rejects.toThrow('SaaS admin only');
    await expect(service.deleteOwnerAccount(outsider, 'owner-1', { reason: 'x' })).rejects.toThrow('SaaS admin only');
    await expect(service.resetOwnerAccountPassword(outsider, 'owner-1')).rejects.toThrow('SaaS admin only');
  });
});
