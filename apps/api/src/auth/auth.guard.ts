import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DbService } from '../db/db.service';
import { IS_PUBLIC_KEY } from './decorators';
import { AssignedBranch, AuthedUser } from './auth.types';
import { isBranchManagementAccount, pickResolvedBranchId } from './branch-resolution';
import { snapshotModules, snapshotPages } from '../subscriptions/branch-plan-terms';
import { totpSuspended } from './totp-suspension';
import { assertActionAccess, assertPanelAccess, computeEffectiveRights } from './rights';

const TOTP_ALLOWED_PATHS = ['/api/auth/me', '/api/auth/logout', '/api/auth/totp/enroll', '/api/auth/totp/confirm', '/api/auth/totp/recovery-codes'];

/**
 * Server-side enforcement on every request (build standards: hiding a button
 * is not security). Verifies the JWT, confirms the session is not revoked,
 * loads roles/rights, and applies the TOTP enrollment gate: a user who must
 * enroll (SaaS admin, owner/manager roles) can reach ONLY the enrollment
 * endpoints until enrollment is complete (spec section 16).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly db: DbService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing bearer token');
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Identity binding (tenant-isolation sweep Lane E): the session row is
    // the authority, not the JWT claims. Session -> employee -> company
    // must all agree with the token, and the employee must still be live
    // and active — a token minted for one employee/company can never be
    // replayed as another, and deleting/deactivating an account kills its
    // existing sessions on the next request.
    const sessions = await this.db.platformQuery<{
      revoked_at: string | null; last_seen_at: string | null;
      employee_id: string; company_id: string; branch_id: string | null;
      is_active: boolean; deleted_at: string | null; company_is_platform: boolean;
    }>(
      `SELECT s.revoked_at, s.last_seen_at, e.id AS employee_id, e.company_id,
              e.branch_id, e.is_active, e.deleted_at, c.is_platform AS company_is_platform
         FROM sessions s
         JOIN employees e ON e.id = s.employee_id
         JOIN companies c ON c.id = e.company_id
        WHERE s.id = $1`,
      [payload.sid],
    );
    const session = sessions[0];
    if (!session || session.revoked_at) throw new UnauthorizedException('Session revoked');
    if (session.employee_id !== payload.sub || session.company_id !== payload.companyId
      || session.deleted_at || !session.is_active) {
      throw new UnauthorizedException('Session revoked');
    }
    const companyId = session.company_id;
    const companyIsPlatform = session.company_is_platform === true;
    // Sessions screen freshness: stamp activity at most once per 5 minutes.
    const lastSeen = session.last_seen_at ? new Date(session.last_seen_at).getTime() : 0;
    if (Date.now() - lastSeen > 5 * 60000) {
      this.db.platformQuery('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [payload.sid]).catch(() => undefined);
    }

    // Roles/rights are filtered to the caller's company: a role belonging
    // to another company resolves to nothing even if an employee_roles row
    // points at it, and NULL-company (platform) roles count ONLY for
    // employees of the platform company — a tenant employee handed the
    // SaaS Admin role row gains nothing. Soft-deleted roles (migration
    // 0029) likewise resolve to nothing.
    const roleScope = `(r.company_id = $2 OR (r.company_id IS NULL AND $3))`;
    const roleRows = await this.db.platformQuery<{ name: string; company_id: string | null }>(
      `SELECT r.name, r.company_id FROM employee_roles er JOIN roles r ON r.id = er.role_id
        WHERE er.employee_id = $1 AND r.deleted_at IS NULL AND ${roleScope}`,
      [payload.sub, companyId, companyIsPlatform],
    );
    const rightRows = await this.db.platformQuery<{ right_key: string }>(
      `SELECT DISTINCT rr.right_key FROM employee_roles er JOIN roles r ON r.id = er.role_id
         JOIN role_rights rr ON rr.role_id = er.role_id
        WHERE er.employee_id = $1 AND r.deleted_at IS NULL AND ${roleScope}`,
      [payload.sub, companyId, companyIsPlatform],
    );

    // Three-tier RBAC (adoption A2): role rights, then per-user overrides —
    // 'grant' adds a right, 'revoke' removes a role-granted right. Overrides
    // Revoke wins over role, grant and '*' (owner plan 15 Dec 2026).
    // employee_rights arrives with
    // migration 0025; until it exists the override load is skipped.
    let { rights: effectiveRights, revokedRights } = computeEffectiveRights(rightRows.map((r) => r.right_key), []);
    try {
      const overrides = await this.db.platformQuery<{ right_key: string; effect: string }>(
        'SELECT right_key, effect FROM employee_rights WHERE employee_id = $1',
        [payload.sub],
      );
      ({ rights: effectiveRights, revokedRights } = computeEffectiveRights(rightRows.map((r) => r.right_key), overrides));
    } catch {
      // employee_rights table not present yet (pre-0025 database): role rights only.
    }

    // The company's module grants (build rule 7: access = company grant
    // INTERSECT role right). Loaded once per request; requireRight uses it
    // to refuse module rights the company's package does not include.
    const moduleRows = await this.db.platformQuery<{ module_key: string }>(
      'SELECT module_key FROM company_modules WHERE company_id = $1',
      [companyId],
    );
    // The company's page-level grants (owner, 9 Dec 2026). Empty = the
    // company is not page-gated (legacy/grandfathered), same posture as
    // an empty module list.
    const pageRows = await this.db.platformQuery<{ page_key: string }>(
      'SELECT page_key FROM company_pages WHERE company_id = $1',
      [companyId],
    );
    // Central branch resolution (owner bug, 16 Dec 2026): the account's
    // working branch is NOT only employees.branch_id. A Manager assigned
    // Main Branch in Staff (employee_branches) with a NULL home branch
    // was refused by Gold Cast et al. Load the live same-company
    // assignments and resolve: live home branch if valid, else primary
    // assigned, else first assigned. A home branch that is deleted or
    // belongs to another company never resolves. See branch-resolution.ts.
    const homeBranchId = session.branch_id ?? null;
    let assignedBranches: AssignedBranch[] = [];
    let homeIsLive = false;
    try {
      const assignedRows = await this.db.platformQuery<{
        id: string; name: string; code: string; is_primary: boolean;
      }>(
        `SELECT b.id, b.name, b.code, eb.is_primary
           FROM employee_branches eb
           JOIN branches b ON b.id = eb.branch_id
            AND b.company_id = $2 AND b.deleted_at IS NULL
          WHERE eb.employee_id = $1
          ORDER BY eb.is_primary DESC, b.name ASC, b.code ASC`,
        [payload.sub, companyId],
      );
      assignedBranches = assignedRows.map((r) => ({
        id: r.id, name: r.name, code: r.code, isPrimary: r.is_primary === true,
      }));
      if (homeBranchId) {
        homeIsLive = assignedBranches.some((b) => b.id === homeBranchId);
        if (!homeIsLive) {
          const homeRows = await this.db.platformQuery<{ id: string }>(
            'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
            [homeBranchId, companyId],
          );
          homeIsLive = !!homeRows[0];
        }
      }
    } catch {
      // employee_branches not present yet (pre-0025 database): legacy
      // posture — the home branch alone resolves, exactly as before.
      assignedBranches = [];
      homeIsLive = !!homeBranchId;
    }
    const branchId = pickResolvedBranchId(homeBranchId, homeIsLive, assignedBranches);

    // Per-branch packages (Batches 1+3; single-branch ruling 16 Dec
    // 2026): branch staff resolve modules / pages from their ONE
    // branch's snapshot — this drives /auth/me (menu + typed-URL route
    // guard) and requireRight alike, so package/subscription are keyed
    // to the employee's single branch. Management accounts (Owner,
    // company_admin.manage, SaaS Admin) keep the union of all branch
    // packages: they manage/report across branches and may have no
    // branch at all. Legacy snapshots without lists and grandfathered
    // branches keep the company union exactly as before.
    let modules = moduleRows.map((r) => r.module_key);
    let pages = pageRows.map((r) => r.page_key);
    const roleNames = roleRows.map((r) => r.name);
    const managementAccount = isBranchManagementAccount({
      isPlatform: companyIsPlatform
        && roleRows.some((r) => r.company_id === null && r.name === 'SaaS Admin'),
      roles: roleNames, rights: effectiveRights, revokedRights, modules, pages,
    } as AuthedUser);
    if (branchId && !managementAccount) {
      const subRows = await this.db.platformQuery<{ snapshot: unknown }>(
        'SELECT snapshot FROM branch_subscriptions WHERE branch_id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [branchId, companyId],
      );
      if (subRows[0]) {
        const branchModules = snapshotModules(subRows[0].snapshot);
        if (branchModules !== null) modules = branchModules;
        const branchPages = snapshotPages(subRows[0].snapshot);
        if (branchPages !== null) pages = branchPages;
      }
    }
    const user: AuthedUser = {
      employeeId: payload.sub,
      companyId,
      branchId,
      homeBranchId,
      assignedBranches,
      sessionId: payload.sid,
      deviceId: payload.deviceId ?? null,
      // Platform = SaaS Admin role AND platform-company employee; any
      // other NULL-company role, or the role held from a tenant, is not.
      isPlatform: companyIsPlatform
        && roleRows.some((r) => r.company_id === null && r.name === 'SaaS Admin'),
      roles: roleNames,
      rights: effectiveRights,
      revokedRights,
      modules,
      pages,
      totpPending: !totpSuspended() && !!payload.totpPending,
    };
    req.user = user;

    if (user.totpPending && !TOTP_ALLOWED_PATHS.includes(req.path)) {
      throw new ForbiddenException('TOTP enrollment must be completed before accessing any other screen');
    }
    // Company Admin = management only (owner, 14/15 Dec 2026): panel
    // separation enforced server-side on every route, reads included.
    assertPanelAccess(user, req.method, req.path);
    assertActionAccess(user, req.method, req.originalUrl ?? req.url ?? req.path); // originalUrl keeps ?picker=1
    return true;
  }
}
