import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DbService } from '../db/db.service';
import { IS_PUBLIC_KEY } from './decorators';
import { AuthedUser } from './auth.types';
import { snapshotModules, snapshotPages } from '../subscriptions/branch-plan-terms';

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

    const sessions = await this.db.platformQuery<{ revoked_at: string | null; last_seen_at: string | null }>(
      'SELECT revoked_at, last_seen_at FROM sessions WHERE id = $1',
      [payload.sid],
    );
    if (sessions.length === 0 || sessions[0].revoked_at) throw new UnauthorizedException('Session revoked');
    // Sessions screen freshness: stamp activity at most once per 5 minutes.
    const lastSeen = sessions[0].last_seen_at ? new Date(sessions[0].last_seen_at).getTime() : 0;
    if (Date.now() - lastSeen > 5 * 60000) {
      this.db.platformQuery('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [payload.sid]).catch(() => undefined);
    }

    // Soft-deleted roles (migration 0029) resolve to nothing: neither their
    // names nor their rights reach the request, even if an employee_roles
    // row still points at one.
    const roleRows = await this.db.platformQuery<{ name: string; company_id: string | null }>(
      `SELECT r.name, r.company_id FROM employee_roles er JOIN roles r ON r.id = er.role_id WHERE er.employee_id = $1 AND r.deleted_at IS NULL`,
      [payload.sub],
    );
    const rightRows = await this.db.platformQuery<{ right_key: string }>(
      `SELECT DISTINCT rr.right_key FROM employee_roles er JOIN roles r ON r.id = er.role_id JOIN role_rights rr ON rr.role_id = er.role_id WHERE er.employee_id = $1 AND r.deleted_at IS NULL`,
      [payload.sub],
    );

    // Three-tier RBAC (adoption A2): role rights, then per-user overrides —
    // 'grant' adds a right, 'revoke' removes a role-granted right. Overrides
    // adjust the explicit right set; the Owner role's '*' is not reducible
    // per-user (change the role instead). employee_rights arrives with
    // migration 0025; until it exists the override load is skipped.
    let effectiveRights = rightRows.map((r) => r.right_key);
    try {
      const overrides = await this.db.platformQuery<{ right_key: string; effect: string }>(
        'SELECT right_key, effect FROM employee_rights WHERE employee_id = $1',
        [payload.sub],
      );
      for (const o of overrides) {
        if (o.effect === 'grant' && !effectiveRights.includes(o.right_key)) effectiveRights.push(o.right_key);
        if (o.effect === 'revoke') effectiveRights = effectiveRights.filter((k) => k !== o.right_key);
      }
    } catch {
      // employee_rights table not present yet (pre-0025 database): role rights only.
    }

    const empRows = await this.db.platformQuery<{ branch_id: string | null }>(
      'SELECT branch_id FROM employees WHERE id = $1',
      [payload.sub],
    );
    // The company's module grants (build rule 7: access = company grant
    // INTERSECT role right). Loaded once per request; requireRight uses it
    // to refuse module rights the company's package does not include.
    const moduleRows = await this.db.platformQuery<{ module_key: string }>(
      'SELECT module_key FROM company_modules WHERE company_id = $1',
      [payload.companyId],
    );
    // The company's page-level grants (owner, 9 Dec 2026). Empty = the
    // company is not page-gated (legacy/grandfathered), same posture as
    // an empty module list.
    const pageRows = await this.db.platformQuery<{ page_key: string }>(
      'SELECT page_key FROM company_pages WHERE company_id = $1',
      [payload.companyId],
    );
    // Per-branch packages (Batches 1+3): branch staff resolve modules /
    // pages from their HOME BRANCH snapshot — this drives /auth/me (menu
    // + typed-URL route guard) and requireRight alike. Owner-role
    // accounts keep the union of all branch packages (their home branch
    // is just the first branch). Legacy snapshots without lists and
    // grandfathered branches keep the company union exactly as before.
    let modules = moduleRows.map((r) => r.module_key);
    let pages = pageRows.map((r) => r.page_key);
    const branchId = empRows[0]?.branch_id ?? null;
    const roleNames = roleRows.map((r) => r.name);
    if (branchId && !roleNames.includes('Owner')) {
      const subRows = await this.db.platformQuery<{ snapshot: unknown }>(
        'SELECT snapshot FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL',
        [branchId],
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
      companyId: payload.companyId,
      branchId,
      sessionId: payload.sid,
      deviceId: payload.deviceId ?? null,
      isPlatform: roleRows.some((r) => r.company_id === null),
      roles: roleNames,
      rights: effectiveRights,
      modules,
      pages,
      totpPending: !!payload.totpPending,
    };
    req.user = user;

    if (user.totpPending && !TOTP_ALLOWED_PATHS.includes(req.path)) {
      throw new ForbiddenException('TOTP enrollment must be completed before accessing any other screen');
    }
    return true;
  }
}
