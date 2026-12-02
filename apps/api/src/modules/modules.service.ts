import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * The ONE module registry (spec sections 9/16, build rule 7).
 * Access = (module granted to the company) INTERSECT (right held by the role),
 * enforced server-side here and in guards — never by hiding UI alone.
 */
@Injectable()
export class ModulesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  /** Registry with this company's grants and the caller's rights. */
  async myModules(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT r.module_key, r.display_name, r.sort_order,
                (cm.module_key IS NOT NULL) AS granted_to_company
           FROM module_registry r
           LEFT JOIN company_modules cm ON cm.module_key = r.module_key AND cm.company_id = $1
          ORDER BY r.sort_order, r.display_name`,
        [user.companyId],
      );
      return res.rows.map((row) => ({
        ...row,
        usable_by_me:
          row.granted_to_company &&
          (user.rights.includes('*') || user.rights.includes(`${row.module_key}.use`)),
      }));
    });
  }

  // ---------- SaaS admin surface (spec section 16) ----------
  async listCompanies(user: AuthedUser) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT c.id, c.name, c.status, c.created_at,
              (SELECT COUNT(*) FROM branches b WHERE b.company_id = c.id AND b.deleted_at IS NULL) AS branch_count
         FROM companies c WHERE c.deleted_at IS NULL ORDER BY c.created_at DESC`,
    );
  }

  async createCompany(
    user: AuthedUser,
    dto: { name: string; branchName: string; branchCode: string; adminName: string; adminEmail: string; adminPassword: string },
  ) {
    this.requirePlatform(user);
    const passwordHash = await this.auth.hashPassword(dto.adminPassword);
    return this.db.withTransaction(async (client) => {
      const comp = await client.query('INSERT INTO companies (name) VALUES ($1) RETURNING id', [dto.name]);
      const companyId: string = comp.rows[0].id;
      const br = await client.query(
        'INSERT INTO branches (company_id, name, code) VALUES ($1,$2,$3) RETURNING id',
        [companyId, dto.branchName, dto.branchCode],
      );
      const emp = await client.query(
        `INSERT INTO employees (company_id, branch_id, full_name, login_email, password_hash)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [companyId, br.rows[0].id, dto.adminName, dto.adminEmail.toLowerCase(), passwordHash],
      );
      const role = await client.query(
        'INSERT INTO roles (company_id, name) VALUES ($1, $2) RETURNING id',
        [companyId, 'Owner'],
      );
      await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)', [emp.rows[0].id, role.rows[0].id]);
      await client.query('INSERT INTO role_rights (role_id, right_key) VALUES ($1, $2)', [role.rows[0].id, '*']);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: companyId,
        action: 'create', newValue: dto.name,
      });
      return { companyId, branchId: br.rows[0].id, adminEmployeeId: emp.rows[0].id };
    });
  }

  /** Registry with one company's grant state — the admin portal's editor data. */
  async companyModules(user: AuthedUser, companyId: string) {
    this.requirePlatform(user);
    const exists = await this.db.platformQuery<{ id: string }>(
      'SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL',
      [companyId],
    );
    if (!exists[0]) throw new NotFoundException('Company not found');
    return this.db.platformQuery(
      `SELECT r.module_key, r.display_name, r.sort_order,
              (cm.module_key IS NOT NULL) AS granted
         FROM module_registry r
         LEFT JOIN company_modules cm ON cm.module_key = r.module_key AND cm.company_id = $1
        ORDER BY r.sort_order, r.display_name`,
      [companyId],
    );
  }

  async setCompanyModules(user: AuthedUser, companyId: string, moduleKeys: string[]) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const exists = await client.query('SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!exists.rows[0]) throw new NotFoundException('Company not found');
      await client.query('DELETE FROM company_modules WHERE company_id = $1', [companyId]);
      for (const key of moduleKeys) {
        await client.query(
          'INSERT INTO company_modules (company_id, module_key) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [companyId, key],
        );
      }
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'company_modules', entityId: companyId,
        action: 'edit', fieldName: 'modules', newValue: moduleKeys.join(','),
      });
      return { ok: true, modules: moduleKeys };
    });
  }
  /** Company profile for the web app shell: company + branch names and the
   *  caller's current device (for the first-login labelling prompt, spec 11.2). */
  async myCompanyProfile(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const comp = await client.query('SELECT id, name, status FROM companies WHERE id = $1', [user.companyId]);
      const branches = await client.query(
        'SELECT id, name, code, is_opened FROM branches WHERE company_id = $1 AND deleted_at IS NULL ORDER BY code',
        [user.companyId],
      );
      let device: any = null;
      if (user.deviceId) {
        const dev = await client.query('SELECT id, label FROM devices WHERE id = $1', [user.deviceId]);
        device = dev.rows[0] ?? null;
      }
      return { company: comp.rows[0] ?? null, branches: branches.rows, device };
    });
  }
}
