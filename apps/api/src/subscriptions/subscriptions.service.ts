import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import {
  ALWAYS_GRANTED_PAGE_KEYS,
  allPagesForModules,
  deriveModules,
  isKnownPageKey,
  pagesForModule,
} from '../modules/page-registry';

export interface PlanInput {
  name: string;
  durationMonths: number;
  price: number;
  branchLimit?: number;
  employeeLimit?: number | null;
  counterLimit?: number | null;
  trialDays?: number;
  graceDays?: number;
  moduleKeys?: string[];
  /** Page-level grants (owner, 9 Dec 2026). When present, pageKeys is the
   *  source of truth and moduleKeys is derived from it (a module is granted
   *  when at least one of its pages is granted). When absent, moduleKeys is
   *  honoured as before and expands to all of each module's pages. */
  pageKeys?: string[];
  featureFlags?: Record<string, unknown>;
}

export type PlanPatchInput = Partial<PlanInput>;

const ALLOWED_DURATION_MONTHS = [1, 2, 6, 12] as const;

const PLAN_COLUMNS = `
  p.id, p.name, p.duration_months, p.price, p.branch_limit, p.employee_limit, p.counter_limit,
  p.trial_days, p.grace_days, p.feature_flags, p.is_active, p.created_at,
  p.deleted_at, p.deleted_by, p.delete_reason
`;

/**
 * SaaS subscription plan templates (spec section 16.2, adoption A3/A20).
 *
 * A plan is a reusable sales template. Creating or editing it writes only
 * subscription_plans + plan_modules. In particular, PATCH never touches
 * company_subscriptions or branch_subscriptions: companies already assigned
 * a plan keep the terms captured in their subscription snapshots.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  private auditContext(user: AuthedUser) {
    return {
      companyId: null,
      employeeId: user.employeeId,
      sessionId: user.sessionId,
      deviceId: user.deviceId,
      entityTable: 'subscription_plans',
    };
  }

  private assertDuration(durationMonths: unknown) {
    if (!ALLOWED_DURATION_MONTHS.includes(durationMonths as (typeof ALLOWED_DURATION_MONTHS)[number])) {
      throw new BadRequestException('durationMonths must be one of 1, 2, 6, or 12 months');
    }
  }

  private assertPlainObject(value: unknown, fieldName: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException(`${fieldName} must be a JSON object`);
    }
    return value as Record<string, unknown>;
  }

  private assertNonNegativeInteger(value: unknown, fieldName: string) {
    if (!Number.isInteger(value) || Number(value) < 0) {
      throw new BadRequestException(`${fieldName} must be a non-negative integer`);
    }
  }

  private assertPositiveInteger(value: unknown, fieldName: string) {
    if (!Number.isInteger(value) || Number(value) < 1) {
      throw new BadRequestException(`${fieldName} must be a positive integer`);
    }
  }

  private validatePlanValues(dto: PlanPatchInput, partial: boolean) {
    if (!partial || dto.name !== undefined) {
      if (typeof dto.name !== 'string' || dto.name.trim().length === 0) {
        throw new BadRequestException('name must not be empty');
      }
      // REQ-125 universal rule: master names <= 80 chars (price >= 0 is
      // already enforced below).
      if (dto.name.trim().length > 80) {
        throw new BadRequestException('Plan name cannot be longer than 80 characters');
      }
    }
    if (!partial || dto.durationMonths !== undefined) this.assertDuration(dto.durationMonths);
    if (!partial || dto.price !== undefined) {
      if (typeof dto.price !== 'number' || !Number.isFinite(dto.price) || dto.price < 0) {
        throw new BadRequestException('price must be a non-negative number');
      }
    }
    if (dto.branchLimit !== undefined) this.assertPositiveInteger(dto.branchLimit, 'branchLimit');
    if (dto.employeeLimit !== undefined && dto.employeeLimit !== null) {
      this.assertPositiveInteger(dto.employeeLimit, 'employeeLimit');
    }
    if (dto.counterLimit !== undefined && dto.counterLimit !== null) {
      this.assertPositiveInteger(dto.counterLimit, 'counterLimit');
    }
    if (dto.trialDays !== undefined) this.assertNonNegativeInteger(dto.trialDays, 'trialDays');
    if (dto.graceDays !== undefined) this.assertNonNegativeInteger(dto.graceDays, 'graceDays');
    if (dto.featureFlags !== undefined) this.assertPlainObject(dto.featureFlags, 'featureFlags');
  }

  private async validateModuleKeys(client: PoolClient, moduleKeys: string[]): Promise<string[]> {
    if (!Array.isArray(moduleKeys)) throw new BadRequestException('moduleKeys must be an array');
    const uniqueKeys = [...new Set(moduleKeys)];
    if (uniqueKeys.some((key) => typeof key !== 'string' || key.trim().length === 0)) {
      throw new BadRequestException('Unknown module key(s): (blank)');
    }
    if (uniqueKeys.length === 0) return [];

    const res = await client.query('SELECT module_key FROM module_registry WHERE module_key = ANY($1::text[])', [uniqueKeys]);
    const known = new Set<string>(res.rows.map((row: any) => row.module_key));
    const unknown = uniqueKeys.filter((key) => !known.has(key));
    if (unknown.length > 0) {
      throw new BadRequestException(`Unknown module key(s): ${unknown.join(', ')}`);
    }
    return uniqueKeys;
  }

  private validatePageKeys(pageKeys: string[]): string[] {
    if (!Array.isArray(pageKeys)) throw new BadRequestException('pageKeys must be an array');
    const uniqueKeys = [...new Set(pageKeys)];
    const unknown = uniqueKeys.filter((key) => typeof key !== 'string' || !isKnownPageKey(key));
    if (unknown.length > 0) {
      throw new BadRequestException(`Unknown page key(s): ${unknown.join(', ')}`);
    }
    return uniqueKeys;
  }

  /** Resolve a plan write to its page list + derived module list. pageKeys
   *  wins when present; otherwise moduleKeys expand to all of their pages.
   *  Dashboard is in every plan (owner, 15 Dec 2026 — separate grantable
   *  page, package availability unchanged), so it is force-included
   *  however the plan was written. */
  private async resolvePlanPages(
    client: PoolClient,
    dto: { moduleKeys?: string[]; pageKeys?: string[] },
  ): Promise<{ pageKeys: string[]; moduleKeys: string[] }> {
    if (dto.pageKeys !== undefined) {
      const pageKeys = [...new Set([...this.validatePageKeys(dto.pageKeys), ...ALWAYS_GRANTED_PAGE_KEYS])];
      return { pageKeys, moduleKeys: deriveModules(pageKeys) };
    }
    const moduleKeys = await this.validateModuleKeys(client, dto.moduleKeys ?? []);
    const pageKeys = [...new Set([...allPagesForModules(moduleKeys), ...ALWAYS_GRANTED_PAGE_KEYS])];
    return { pageKeys, moduleKeys: deriveModules(pageKeys) };
  }

  private async writePlanGrants(client: PoolClient, planId: string, pageKeys: string[], moduleKeys: string[]) {
    await client.query('DELETE FROM plan_pages WHERE plan_id = $1', [planId]);
    for (const pageKey of pageKeys) {
      await client.query('INSERT INTO plan_pages (plan_id, page_key) VALUES ($1,$2)', [planId, pageKey]);
    }
    await client.query('DELETE FROM plan_modules WHERE plan_id = $1', [planId]);
    for (const moduleKey of moduleKeys) {
      await client.query('INSERT INTO plan_modules (plan_id, module_key) VALUES ($1,$2)', [planId, moduleKey]);
    }
  }

  private async fetchPlanWithClient(client: PoolClient, id: string, deleted: boolean | 'any' = false) {
    const deletedClause = deleted === 'any' ? '' : deleted ? 'AND p.deleted_at IS NOT NULL' : 'AND p.deleted_at IS NULL';
    const res = await client.query(
      `SELECT ${PLAN_COLUMNS},
              COALESCE(array_agg(pm.module_key ORDER BY pm.module_key) FILTER (WHERE pm.module_key IS NOT NULL), '{}') AS module_keys,
              (SELECT COUNT(*)::int FROM company_subscriptions cs WHERE cs.plan_id = p.id AND cs.status <> 'closed') AS company_count,
              (SELECT COUNT(*)::int FROM branch_subscriptions bs WHERE bs.plan_id = p.id AND bs.deleted_at IS NULL AND bs.status IN ('trialing','active','grace')) AS active_branch_count,
              (SELECT COALESCE(array_agg(pp.page_key ORDER BY pp.page_key), '{}') FROM plan_pages pp WHERE pp.plan_id = p.id) AS page_keys
         FROM subscription_plans p
         LEFT JOIN plan_modules pm ON pm.plan_id = p.id
        WHERE p.id = $1 ${deletedClause}
        GROUP BY p.id`,
      [id],
    );
    return res.rows[0] ?? null;
  }

  private async planDetail(row: any) {
    const modules = await this.db.platformQuery(
      `SELECT r.module_key, r.display_name, r.sort_order,
              (pm.module_key IS NOT NULL) AS ticked
         FROM module_registry r
         LEFT JOIN plan_modules pm ON pm.plan_id = $1 AND pm.module_key = r.module_key
        ORDER BY r.sort_order, r.display_name`,
      [row.id],
    );
    const pageRows = await this.db.platformQuery<{ page_key: string }>(
      'SELECT page_key FROM plan_pages WHERE plan_id = $1',
      [row.id],
    );
    const grantedPages = new Set(pageRows.map((r) => r.page_key));
    return {
      ...row,
      page_keys: [...grantedPages],
      modules: modules.map((m: any) => ({
        ...m,
        pages: pagesForModule(m.module_key).map((page) => ({ ...page, ticked: grantedPages.has(page.page_key) })),
      })),
    };
  }

  async listPlans(user: AuthedUser, deleted = false) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT ${PLAN_COLUMNS},
              COALESCE(array_agg(pm.module_key ORDER BY pm.module_key) FILTER (WHERE pm.module_key IS NOT NULL), '{}') AS module_keys,
              (SELECT COUNT(*)::int FROM company_subscriptions cs WHERE cs.plan_id = p.id AND cs.status <> 'closed') AS company_count,
              (SELECT COUNT(*)::int FROM branch_subscriptions bs WHERE bs.plan_id = p.id AND bs.deleted_at IS NULL AND bs.status IN ('trialing','active','grace')) AS active_branch_count,
              (SELECT COALESCE(array_agg(pp.page_key ORDER BY pp.page_key), '{}') FROM plan_pages pp WHERE pp.plan_id = p.id) AS page_keys
         FROM subscription_plans p
         LEFT JOIN plan_modules pm ON pm.plan_id = p.id
        WHERE ${deleted ? 'p.deleted_at IS NOT NULL' : 'p.deleted_at IS NULL'}
        GROUP BY p.id
        ORDER BY p.created_at DESC`,
    );
  }

  async getPlan(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT ${PLAN_COLUMNS},
              COALESCE(array_agg(pm.module_key ORDER BY pm.module_key) FILTER (WHERE pm.module_key IS NOT NULL), '{}') AS module_keys,
              (SELECT COUNT(*)::int FROM company_subscriptions cs WHERE cs.plan_id = p.id AND cs.status <> 'closed') AS company_count,
              (SELECT COUNT(*)::int FROM branch_subscriptions bs WHERE bs.plan_id = p.id AND bs.deleted_at IS NULL AND bs.status IN ('trialing','active','grace')) AS active_branch_count,
              (SELECT COALESCE(array_agg(pp.page_key ORDER BY pp.page_key), '{}') FROM plan_pages pp WHERE pp.plan_id = p.id) AS page_keys
         FROM subscription_plans p
         LEFT JOIN plan_modules pm ON pm.plan_id = p.id
        WHERE p.id = $1
        GROUP BY p.id`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Subscription plan not found');
    return this.planDetail(rows[0]);
  }

  async createPlan(user: AuthedUser, dto: PlanInput) {
    this.requirePlatform(user);
    this.validatePlanValues(dto, false);

    const planId = await this.db.withTransaction(async (client) => {
      const { pageKeys, moduleKeys } = await this.resolvePlanPages(client, dto);
      const inserted = await client.query(
        `INSERT INTO subscription_plans
           (name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
         RETURNING id`,
        [
          dto.name.trim(),
          dto.durationMonths,
          String(dto.price),
          dto.branchLimit ?? 9999, // branch cap retired (per-branch packages)
          dto.employeeLimit ?? null,
          dto.counterLimit ?? null,
          dto.trialDays ?? 14,
          dto.graceDays ?? 7,
          JSON.stringify(dto.featureFlags ?? {}),
        ],
      );
      const id: string = inserted.rows[0].id;
      await this.writePlanGrants(client, id, pageKeys, moduleKeys);
      await this.audit.log(client, {
        ...this.auditContext(user),
        entityId: id,
        action: 'create',
        newValue: dto.name.trim(),
      });
      return id;
    });

    return this.getPlan(user, planId);
  }

  async updatePlan(user: AuthedUser, id: string, dto: PlanPatchInput) {
    this.requirePlatform(user);
    this.validatePlanValues(dto, true);

    await this.db.withTransaction(async (client) => {
      const before = await this.fetchPlanWithClient(client, id, false);
      if (!before) throw new NotFoundException('Subscription plan not found');

      const updates: { column: string; value: unknown }[] = [];
      if (dto.name !== undefined) updates.push({ column: 'name', value: dto.name.trim() });
      if (dto.durationMonths !== undefined) updates.push({ column: 'duration_months', value: dto.durationMonths });
      if (dto.price !== undefined) updates.push({ column: 'price', value: String(dto.price) });
      if (dto.branchLimit !== undefined) updates.push({ column: 'branch_limit', value: dto.branchLimit });
      if (dto.employeeLimit !== undefined) updates.push({ column: 'employee_limit', value: dto.employeeLimit });
      if (dto.counterLimit !== undefined) updates.push({ column: 'counter_limit', value: dto.counterLimit });
      if (dto.trialDays !== undefined) updates.push({ column: 'trial_days', value: dto.trialDays });
      if (dto.graceDays !== undefined) updates.push({ column: 'grace_days', value: dto.graceDays });
      if (dto.featureFlags !== undefined) updates.push({ column: 'feature_flags', value: JSON.stringify(dto.featureFlags) });

      if (updates.length > 0) {
        const setClause = updates
          .map((update, index) => `${update.column} = $${index + 2}${update.column === 'feature_flags' ? '::jsonb' : ''}`)
          .join(', ');
        await client.query(`UPDATE subscription_plans SET ${setClause} WHERE id = $1 AND deleted_at IS NULL`, [
          id,
          ...updates.map((update) => update.value),
        ]);
      }

      const after: Record<string, unknown> = { ...before };
      for (const update of updates) {
        after[update.column] =
          update.column === 'price' && Number(before.price) === Number(update.value) ? before.price : update.value;
      }
      const scalarFields = updates.map((update) => update.column).filter((column) => column !== 'feature_flags');
      await this.audit.logDiff(
        client,
        { ...this.auditContext(user), entityId: id },
        before,
        after,
        scalarFields,
      );
      if (dto.featureFlags !== undefined && JSON.stringify(before.feature_flags) !== JSON.stringify(dto.featureFlags)) {
        await this.audit.log(client, {
          ...this.auditContext(user),
          entityId: id,
          action: 'edit',
          fieldName: 'feature_flags',
          oldValue: JSON.stringify(before.feature_flags),
          newValue: JSON.stringify(dto.featureFlags),
        });
      }

      if (dto.pageKeys !== undefined || dto.moduleKeys !== undefined) {
        const { pageKeys, moduleKeys } = await this.resolvePlanPages(client, dto);
        const oldPageKeys: string[] = before.page_keys ?? [];
        if (JSON.stringify([...oldPageKeys].sort()) !== JSON.stringify([...pageKeys].sort())) {
          await this.writePlanGrants(client, id, pageKeys, moduleKeys);
          await this.audit.log(client, {
            ...this.auditContext(user),
            entityId: id,
            action: 'edit',
            fieldName: 'pages',
            oldValue: oldPageKeys.join(','),
            newValue: pageKeys.join(','),
          });
          const oldKeys: string[] = before.module_keys ?? [];
          if (JSON.stringify([...oldKeys].sort()) !== JSON.stringify([...moduleKeys].sort())) {
            await this.audit.log(client, {
              ...this.auditContext(user),
              entityId: id,
              action: 'edit',
              fieldName: 'modules',
              oldValue: oldKeys.join(','),
              newValue: moduleKeys.join(','),
            });
          }
        }
      }
    });

    return this.getPlan(user, id);
  }

  private async setPlanActive(user: AuthedUser, id: string, isActive: boolean) {
    this.requirePlatform(user);
    await this.db.withTransaction(async (client) => {
      const before = await this.fetchPlanWithClient(client, id, false);
      if (!before) throw new NotFoundException('Subscription plan not found');
      if (before.is_active !== isActive) {
        await client.query('UPDATE subscription_plans SET is_active = $2 WHERE id = $1 AND deleted_at IS NULL', [id, isActive]);
        await this.audit.logDiff(
          client,
          { ...this.auditContext(user), entityId: id },
          before,
          { ...before, is_active: isActive },
          ['is_active'],
        );
      }
    });
    return this.getPlan(user, id);
  }

  async activatePlan(user: AuthedUser, id: string) {
    return this.setPlanActive(user, id, true);
  }

  async deactivatePlan(user: AuthedUser, id: string) {
    return this.setPlanActive(user, id, false);
  }

  async deletePlan(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    const cleanReason = reason?.trim();
    if (!cleanReason || cleanReason.length < 3) {
      throw new BadRequestException('A delete reason of at least 3 characters is required');
    }

    await this.db.withTransaction(async (client) => {
      const before = await this.fetchPlanWithClient(client, id, false);
      if (!before) throw new NotFoundException('Subscription plan not found');
      const live = await client.query(
        "SELECT COUNT(*)::int AS n FROM company_subscriptions WHERE plan_id = $1 AND status <> 'closed'",
        [id],
      );
      if (live.rows[0].n > 0) {
        throw new ConflictException(
          `This plan cannot be deleted because ${live.rows[0].n} live company subscription(s) reference it. Close those subscriptions first.`,
        );
      }
      await client.query(
        'UPDATE subscription_plans SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND deleted_at IS NULL',
        [id, user.employeeId, cleanReason],
      );
      await this.audit.log(client, {
        ...this.auditContext(user),
        entityId: id,
        action: 'delete',
        oldValue: before.name,
        reason: cleanReason,
      });
    });

    return { ok: true };
  }

  async restorePlan(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    await this.db.withTransaction(async (client) => {
      const before = await this.fetchPlanWithClient(client, id, true);
      if (!before) throw new NotFoundException('Deleted subscription plan not found');
      await client.query(
        'UPDATE subscription_plans SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
        [id],
      );
      await this.audit.log(client, {
        ...this.auditContext(user),
        entityId: id,
        action: 'restore',
        newValue: before.name,
      });
    });
    return this.getPlan(user, id);
  }
}
