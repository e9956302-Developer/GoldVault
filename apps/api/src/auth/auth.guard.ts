import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { DbService } from '../db/db.service';
import { IS_PUBLIC_KEY } from './decorators';
import { AuthedUser } from './auth.types';

const TOTP_ALLOWED_PATHS = ['/api/auth/me', '/api/auth/logout', '/api/auth/totp/enroll', '/api/auth/totp/confirm'];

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

    const sessions = await this.db.platformQuery<{ revoked_at: string | null }>(
      'SELECT revoked_at FROM sessions WHERE id = $1',
      [payload.sid],
    );
    if (sessions.length === 0 || sessions[0].revoked_at) throw new UnauthorizedException('Session revoked');

    const roleRows = await this.db.platformQuery<{ name: string; company_id: string | null }>(
      `SELECT r.name, r.company_id FROM employee_roles er JOIN roles r ON r.id = er.role_id WHERE er.employee_id = $1`,
      [payload.sub],
    );
    const rightRows = await this.db.platformQuery<{ right_key: string }>(
      `SELECT DISTINCT rr.right_key FROM employee_roles er JOIN role_rights rr ON rr.role_id = er.role_id WHERE er.employee_id = $1`,
      [payload.sub],
    );

    const user: AuthedUser = {
      employeeId: payload.sub,
      companyId: payload.companyId,
      sessionId: payload.sid,
      deviceId: payload.deviceId ?? null,
      isPlatform: roleRows.some((r) => r.company_id === null),
      roles: roleRows.map((r) => r.name),
      rights: rightRows.map((r) => r.right_key),
      totpPending: !!payload.totpPending,
    };
    req.user = user;

    if (user.totpPending && !TOTP_ALLOWED_PATHS.includes(req.path)) {
      throw new ForbiddenException('TOTP enrollment must be completed before accessing any other screen');
    }
    return true;
  }
}
