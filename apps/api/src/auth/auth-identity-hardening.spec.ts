import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

/**
 * Tenant-isolation sweep Lane E: identity hardening.
 * - AuthGuard binds session -> employee -> company (JWT claims alone are
 *   never trusted) and refuses deleted/inactive employees.
 * - Roles/rights resolve only from the caller's company; NULL-company
 *   platform roles count only for platform-company employees.
 * - isPlatform = 'SaaS Admin' role AND platform company, not any
 *   NULL-company role.
 * - labelDevice is company-scoped.
 */

const TENANT = { sub: 'emp-1', companyId: 'co-1', sid: 'ses-1', deviceId: null, totpPending: false };
const PLATFORM = { sub: 'admin-1', companyId: 'co-platform', sid: 'ses-2', deviceId: null, totpPending: false };

function harness(payload: any, session: any, roles: any[] = [], rights: any[] = []) {
  const calls: { sql: string; params: any[] }[] = [];
  const db = {
    platformQuery: jest.fn(async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      if (flat.includes('FROM sessions s')) return session ? [session] : [];
      if (flat.includes('SELECT r.name, r.company_id')) return roles;
      if (flat.includes('role_rights')) return rights;
      return [];
    }),
  };
  const guard = new AuthGuard(
    { verifyAsync: jest.fn(async () => payload) } as any,
    db as any,
    { getAllAndOverride: jest.fn(() => false) } as any,
  );
  const req: any = { headers: { authorization: 'Bearer x' }, path: '/api/auth/me' };
  const ctx: any = {
    getHandler: () => ({}), getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => req }),
  };
  return { guard, ctx, req, calls };
}

const tenantSession = {
  revoked_at: null, last_seen_at: new Date().toISOString(),
  employee_id: 'emp-1', company_id: 'co-1', branch_id: 'br-1',
  is_active: true, deleted_at: null, company_is_platform: false,
};
const platformSession = {
  ...tenantSession, employee_id: 'admin-1', company_id: 'co-platform',
  branch_id: null, company_is_platform: true,
};

describe('AuthGuard session binding', () => {
  it('accepts a session that agrees with the token', async () => {
    const { guard, ctx, req } = harness(TENANT, tenantSession,
      [{ name: 'Owner', company_id: 'co-1' }], [{ right_key: '*' }]);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user.companyId).toBe('co-1');
    expect(req.user.isPlatform).toBe(false);
  });

  it('refuses when the session belongs to a different employee than the token', async () => {
    const { guard, ctx } = harness(TENANT, { ...tenantSession, employee_id: 'emp-2' });
    await expect(guard.canActivate(ctx)).rejects.toThrow('Session revoked');
  });

  it('refuses when the token company differs from the employee company', async () => {
    const { guard, ctx } = harness({ ...TENANT, companyId: 'co-2' }, tenantSession);
    await expect(guard.canActivate(ctx)).rejects.toThrow('Session revoked');
  });

  it('refuses deleted and deactivated employees even with a live session', async () => {
    const del = harness(TENANT, { ...tenantSession, deleted_at: new Date().toISOString() });
    await expect(del.guard.canActivate(del.ctx)).rejects.toThrow('Session revoked');
    const off = harness(TENANT, { ...tenantSession, is_active: false });
    await expect(off.guard.canActivate(off.ctx)).rejects.toThrow('Session revoked');
  });
});

describe('AuthGuard roles/rights company filtering', () => {
  it('role and right queries are scoped to the caller company, platform roles gated on platform company', async () => {
    const { guard, ctx, calls } = harness(TENANT, tenantSession);
    await guard.canActivate(ctx);
    const roleCall = calls.find((c) => c.sql.includes('SELECT r.name, r.company_id'))!;
    const rightCall = calls.find((c) => c.sql.includes('role_rights'))!;
    for (const call of [roleCall, rightCall]) {
      expect(call.sql).toContain('(r.company_id = $2 OR (r.company_id IS NULL AND $3))');
      expect(call.params).toEqual(['emp-1', 'co-1', false]);
    }
  });

  it('a tenant employee is never platform, whatever roles resolve', async () => {
    // Even if a NULL-company role row somehow resolved, isPlatform needs
    // the platform company too.
    const { guard, ctx, req } = harness(TENANT, tenantSession,
      [{ name: 'SaaS Admin', company_id: null }], [{ right_key: '*' }]);
    await guard.canActivate(ctx);
    expect(req.user.isPlatform).toBe(false);
  });

  it('platform-company employee with the SaaS Admin role is platform', async () => {
    const { guard, ctx, req, calls } = harness(PLATFORM, platformSession,
      [{ name: 'SaaS Admin', company_id: null }], [{ right_key: '*' }]);
    await guard.canActivate(ctx);
    expect(req.user.isPlatform).toBe(true);
    const roleCall = calls.find((c) => c.sql.includes('SELECT r.name, r.company_id'))!;
    expect(roleCall.params).toEqual(['admin-1', 'co-platform', true]);
  });

  it('platform-company employee with some other NULL-company role is not platform', async () => {
    const { guard, ctx, req } = harness(PLATFORM, platformSession,
      [{ name: 'Support', company_id: null }], []);
    await guard.canActivate(ctx);
    expect(req.user.isPlatform).toBe(false);
  });
});

describe('labelDevice company scoping', () => {
  function authService(rows: any[]) {
    const calls: { sql: string; params: any[] }[] = [];
    const db = {
      withTenant: jest.fn(async (_c: string, fn: any) => fn({
        query: async (sql: string, params: any[] = []) => {
          calls.push({ sql: sql.replace(/\s+/g, ' '), params });
          return { rows };
        },
      })),
    };
    const audit = { log: jest.fn(async () => undefined) };
    return { svc: new AuthService(db as any, {} as any, audit as any), calls, audit };
  }
  const user = { companyId: 'co-1', employeeId: 'emp-1' };

  it('renames only a device of the caller company', async () => {
    const { svc, calls } = authService([{ id: 'dev-1' }]);
    await expect(svc.labelDevice(user, 'dev-1', 'Counter 1 PC')).resolves.toEqual({ ok: true });
    expect(calls[0].sql).toContain('company_id = $3');
    expect(calls[0].params).toEqual(['Counter 1 PC', 'dev-1', 'co-1']);
  });

  it('a foreign device id is not found and writes no audit entry', async () => {
    const { svc, audit } = authService([]);
    await expect(svc.labelDevice(user, 'dev-foreign', 'x')).rejects.toThrow('Device not found');
    expect(audit.log).not.toHaveBeenCalled();
  });
});
