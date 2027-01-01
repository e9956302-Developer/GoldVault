import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { vDec, vText, vWeight } from '../common/validate';
import {
  computeCastCalculation,
  CastCalculationInput,
  CastCalculationResult,
  PurityMode,
} from '../common/cast-calculator';

/**
 * Cast Calculator (owner plan, 1 Jan 2027): a caster's working
 * calculation, saved as a record with full view/edit/delete/restore/
 * export. It posts NOTHING — no Gold Cast document, party balance,
 * stock, counter session or numbering is touched. The server always
 * recomputes from the inputs with exact rational arithmetic; any
 * client-sent result is ignored.
 *
 * Access: cast_calculator.<action> rights inside the gold_cast
 * package module (RIGHT_MODULE), package ∩ rights on every endpoint.
 * Owner (management-only) is refused as an operation right; SaaS
 * Admin is refused explicitly. Branch scoping: an employee works
 * only in their single branch (Manager included) — records of other
 * branches are invisible, exactly like a foreign company's.
 */

const PURITY_MODES: PurityMode[] = ['carat', 'points', 'impurity'];
const NOTE_MAX = 500;
const LINES_MAX = 1000;

export interface CastCalculatorDto {
  targetWeight?: string;
  targetPurityMode?: string;
  targetPurity?: string;
  note?: string | null;
  lines?: { weight?: string; purityMode?: string; purity?: string }[];
}

interface ValidatedInput extends CastCalculationInput {
  note: string | null;
}

@Injectable()
export class CastCalculatorService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx(user: AuthedUser, branchId: string) {
    return {
      companyId: user.companyId, branchId, employeeId: user.employeeId,
      sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable: 'cast_calculations',
    };
  }

  /** Every endpoint: SaaS Admin refused, then the action right
   *  (which refuses the management-only Owner and applies the
   *  gold_cast package gate), then the employee's single branch. */
  private gate(user: AuthedUser, action: string): string {
    if (user.isPlatform) {
      throw new ForbiddenException('Cast Calculator is an employee operation page and is not available to SaaS Admin.');
    }
    requireRight(user, `cast_calculator.${action}`);
    return resolveAccountBranch(user);
  }

  /** All field errors together, nothing partially saved (owner
   *  numeric rule): weights > 0 max 3dp; purity carat 0–24,
   *  points/impurity 0–96 max 3dp; at least one line; note capped. */
  private validate(dto: CastCalculatorDto): ValidatedInput {
    const errors: string[] = [];
    const collect = <T>(fn: () => T, fallback: T): T => {
      try { return fn(); } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Invalid value');
        return fallback;
      }
    };
    const purity = (value: unknown, mode: unknown, field: string): string => {
      const max = mode === 'carat' ? '24' : '96';
      return collect(
        () => vDec(value, field, { min: '0', max, maxDecimals: 3, required: true }),
        '0',
      );
    };
    const mode = (value: unknown, field: string): PurityMode => {
      if (PURITY_MODES.includes(value as PurityMode)) return value as PurityMode;
      errors.push(`${field} must be carat, points or impurity`);
      return 'carat';
    };

    const targetWeight = collect(
      () => vWeight(dto?.targetWeight, 'Target weight', { positive: true, required: true }), '0');
    const targetPurityMode = mode(dto?.targetPurityMode, 'Target purity mode');
    const targetPurity = purity(dto?.targetPurity, dto?.targetPurityMode, 'Target purity');
    const noteText = collect(() => vText(dto?.note, 'Note', { max: NOTE_MAX }), '');

    const rawLines = Array.isArray(dto?.lines) ? dto.lines : [];
    if (!Array.isArray(dto?.lines) || rawLines.length === 0) {
      errors.push('Add at least one available gold line');
    }
    if (rawLines.length > LINES_MAX) {
      errors.push(`Available gold lines cannot be more than ${LINES_MAX}`);
    }
    const lines = rawLines.map((line, i) => ({
      weight: collect(
        () => vWeight(line?.weight, `Line ${i + 1} weight`, { positive: true, required: true }), '0'),
      purityMode: mode(line?.purityMode, `Line ${i + 1} purity mode`),
      purity: purity(line?.purity, line?.purityMode, `Line ${i + 1} purity`),
    }));

    if (errors.length) throw new BadRequestException(errors);
    return {
      targetWeight, targetPurityMode, targetPurity,
      note: noteText === '' ? null : noteText,
      lines,
    };
  }

  private headerValues(input: ValidatedInput, r: CastCalculationResult): unknown[] {
    return [
      input.note, r.targetWeight, input.targetPurityMode, r.targetPurity,
      r.targetCarat, r.targetPoints, r.targetImpurityPoints,
      r.availableWeight, r.pureAvailable, r.remainingWeight,
      r.pureToAdd, r.impurityToAdd, r.status, r.reason,
      r.shortage, r.excessPure, r.excessWeight,
      r.highestReachableCarat, r.highestReachablePoints,
      r.minimumFinalWeight, r.minimumAddition, r.minimumAdditionKind,
      r.finalWeight, r.finalPure, r.finalCarat, r.finalPoints,
    ];
  }

  private async insertLines(client: any, companyId: string, calculationId: string, r: CastCalculationResult) {
    for (const line of r.lines) {
      await client.query(
        `INSERT INTO cast_calculation_lines
           (company_id, calculation_id, line_no, weight, purity_mode, purity,
            carat, points, impurity_points, pure_gold)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [companyId, calculationId, line.lineNo, line.weight, line.purityMode,
         line.purity, line.carat, line.points, line.impurityPoints, line.pureGold],
      );
    }
  }

  /** Record shape shared by create/update/list/details/export. The
   *  computed figures are recomputed exactly from the stored inputs
   *  on read (the stored snapshot columns drive search/totals), so
   *  guidance can never drift from the inputs. */
  private toRecord(row: any, lineRows: any[]) {
    const result = computeCastCalculation({
      targetWeight: String(row.target_weight),
      targetPurityMode: row.target_purity_mode,
      targetPurity: String(row.target_purity),
      lines: lineRows.map((l) => ({
        weight: String(l.weight),
        purityMode: l.purity_mode,
        purity: String(l.purity),
      })),
    });
    return {
      id: row.id,
      companyId: row.company_id,
      branchId: row.branch_id,
      branchName: row.branch_name ?? null,
      employeeId: row.employee_id,
      employeeName: row.employee_name ?? null,
      note: row.note ?? null,
      ...result,
      lines: result.lines.map((line, i) => ({ id: lineRows[i]?.id ?? null, ...line })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at ?? null,
      deleteReason: row.delete_reason ?? null,
    };
  }

  private async loadLines(client: any, companyId: string, ids: string[]): Promise<Map<string, any[]>> {
    const byId = new Map<string, any[]>();
    if (!ids.length) return byId;
    const res = await client.query(
      `SELECT * FROM cast_calculation_lines
        WHERE company_id = $1 AND calculation_id = ANY($2::uuid[])
        ORDER BY calculation_id, line_no`,
      [companyId, ids],
    );
    for (const row of res.rows) {
      const list = byId.get(row.calculation_id) ?? [];
      list.push(row);
      byId.set(row.calculation_id, list);
    }
    return byId;
  }

  private async loadOne(client: any, user: AuthedUser, branchId: string, id: string) {
    const res = await client.query(
      `SELECT c.*, b.name AS branch_name, e.full_name AS employee_name
         FROM cast_calculations c
         LEFT JOIN branches b ON b.id = c.branch_id AND b.company_id = c.company_id
         LEFT JOIN employees e ON e.id = c.employee_id AND e.company_id = c.company_id
        WHERE c.id = $1 AND c.company_id = $2 AND c.branch_id = $3`,
      [id, user.companyId, branchId],
    );
    return res.rows[0] ?? null;
  }

  async create(user: AuthedUser, dto: CastCalculatorDto) {
    const branchId = this.gate(user, 'add');
    const input = this.validate(dto);
    const result = computeCastCalculation(input);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `INSERT INTO cast_calculations
           (company_id, branch_id, employee_id, note, target_weight,
            target_purity_mode, target_purity, target_carat, target_points,
            target_impurity_points, available_weight, pure_available,
            remaining_weight, pure_to_add, impurity_to_add, status, reason,
            shortage, excess_pure, excess_weight, highest_reachable_carat,
            highest_reachable_points, minimum_final_weight, minimum_addition,
            minimum_addition_kind, final_weight, final_pure, final_carat,
            final_points)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
                 $18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)
         RETURNING id`,
        [user.companyId, branchId, user.employeeId, ...this.headerValues(input, result)],
      );
      const id: string = res.rows[0].id;
      await this.insertLines(client, user.companyId, id, result);
      await this.audit.log(client, {
        ...this.ctx(user, branchId), entityId: id, action: 'create',
        newValue: `${result.targetWeight} g at ${result.targetCarat} carat — ${result.status}`
          + (input.note ? ` — ${input.note}` : ''),
      });
      const row = await this.loadOne(client, user, branchId, id);
      const lines = await this.loadLines(client, user.companyId, [id]);
      return this.toRecord(row, lines.get(id) ?? []);
    });
  }

  /** Search + deleted filter shared by list and export. Search
   *  matches note, target weight, target carat, employee and date
   *  text (universal search, owner plan section 7). */
  private filterClause(search?: string, deleted?: boolean) {
    const term = (search ?? '').trim();
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return {
      sql: `c.company_id = $1 AND c.branch_id = $2
        AND (CASE WHEN $3 THEN c.deleted_at IS NOT NULL ELSE c.deleted_at IS NULL END)
        AND ($4::text = '' OR c.note ILIKE $5 ESCAPE '\\'
             OR c.target_weight::text ILIKE $5 ESCAPE '\\'
             OR c.target_carat::text ILIKE $5 ESCAPE '\\'
             OR e.full_name ILIKE $5 ESCAPE '\\'
             OR to_char(c.created_at, 'YYYY-MM-DD HH24:MI') ILIKE $5 ESCAPE '\\'
             OR to_char(c.created_at, 'DD Mon YYYY') ILIKE $5 ESCAPE '\\')`,
      params: (companyId: string, branchId: string) => [companyId, branchId, !!deleted, term, like],
    };
  }

  async list(user: AuthedUser, filter: { search?: string; page?: string; pageSize?: string; deleted?: boolean } = {}) {
    const branchId = this.gate(user, 'view');
    const page = Math.max(1, Number.parseInt(filter.page ?? '1', 10) || 1);
    const pageSize = [10, 20, 50, 100].includes(Number(filter.pageSize))
      ? Number(filter.pageSize) : 20;
    const clause = this.filterClause(filter.search, filter.deleted);
    return this.db.withTenant(user.companyId, async (client) => {
      const params = clause.params(user.companyId, branchId);
      // Totals over the WHOLE filtered set, not the visible page
      // (owner filtered-totals rule, 24 Dec 2026). Pure/impurity
      // totals sum the instruction quantities of possible records
      // only — a not-possible record's algebraic figures are not an
      // instruction and must not pollute the totals.
      const totalsRes = await client.query(
        `SELECT COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE c.status = 'possible')::int AS possible,
                COUNT(*) FILTER (WHERE c.status = 'not_possible')::int AS not_possible,
                COALESCE(SUM(c.target_weight), 0)::text AS target_weight,
                COALESCE(SUM(c.pure_to_add) FILTER (WHERE c.status = 'possible'), 0)::text AS pure_to_add,
                COALESCE(SUM(c.impurity_to_add) FILTER (WHERE c.status = 'possible'), 0)::text AS impurity_to_add
           FROM cast_calculations c
           LEFT JOIN employees e ON e.id = c.employee_id AND e.company_id = c.company_id
          WHERE ${clause.sql}`,
        params,
      );
      const res = await client.query(
        `SELECT c.*, b.name AS branch_name, e.full_name AS employee_name
           FROM cast_calculations c
           LEFT JOIN branches b ON b.id = c.branch_id AND b.company_id = c.company_id
           LEFT JOIN employees e ON e.id = c.employee_id AND e.company_id = c.company_id
          WHERE ${clause.sql}
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT $6 OFFSET $7`,
        [...params, pageSize, (page - 1) * pageSize],
      );
      const lines = await this.loadLines(client, user.companyId, res.rows.map((r: any) => r.id));
      const t = totalsRes.rows[0];
      const num3 = (v: string) => {
        const [whole, frac = ''] = String(v).split('.');
        return `${whole}.${(frac + '000').slice(0, 3)}`;
      };
      return {
        items: res.rows.map((row: any) => this.toRecord(row, lines.get(row.id) ?? [])),
        total: t.count,
        page,
        pageSize,
        totals: {
          count: t.count,
          possible: t.possible,
          notPossible: t.not_possible,
          targetWeight: num3(t.target_weight),
          pureToAdd: num3(t.pure_to_add),
          impurityToAdd: num3(t.impurity_to_add),
        },
      };
    });
  }

  async get(user: AuthedUser, id: string) {
    const branchId = this.gate(user, 'view');
    return this.db.withTenant(user.companyId, async (client) => {
      const row = await this.loadOne(client, user, branchId, id);
      if (!row) throw new NotFoundException('Cast calculation not found');
      const lines = await this.loadLines(client, user.companyId, [id]);
      return this.toRecord(row, lines.get(id) ?? []);
    });
  }

  async update(user: AuthedUser, id: string, dto: CastCalculatorDto) {
    const branchId = this.gate(user, 'edit');
    const input = this.validate(dto);
    const result = computeCastCalculation(input);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await this.loadOne(client, user, branchId, id);
      if (!before || before.deleted_at) throw new NotFoundException('Cast calculation not found');
      const beforeLines = (await this.loadLines(client, user.companyId, [id])).get(id) ?? [];
      const res = await client.query(
        `UPDATE cast_calculations SET
           note = $4, target_weight = $5, target_purity_mode = $6,
           target_purity = $7, target_carat = $8, target_points = $9,
           target_impurity_points = $10, available_weight = $11,
           pure_available = $12, remaining_weight = $13, pure_to_add = $14,
           impurity_to_add = $15, status = $16, reason = $17, shortage = $18,
           excess_pure = $19, excess_weight = $20,
           highest_reachable_carat = $21, highest_reachable_points = $22,
           minimum_final_weight = $23, minimum_addition = $24,
           minimum_addition_kind = $25, final_weight = $26, final_pure = $27,
           final_carat = $28, final_points = $29, updated_at = now()
         WHERE id = $1 AND company_id = $2 AND branch_id = $3
           AND deleted_at IS NULL
         RETURNING id`,
        [id, user.companyId, branchId, ...this.headerValues(input, result)],
      );
      if (!res.rows[0]) throw new NotFoundException('Cast calculation not found');
      await client.query(
        'DELETE FROM cast_calculation_lines WHERE company_id = $1 AND calculation_id = $2',
        [user.companyId, id],
      );
      await this.insertLines(client, user.companyId, id, result);
      const after = await this.loadOne(client, user, branchId, id);
      const auditCtx = { ...this.ctx(user, branchId), entityId: id };
      await this.audit.logDiff(client, auditCtx, before, after, [
        'note', 'target_weight', 'target_purity_mode', 'target_purity',
        'available_weight', 'pure_available', 'pure_to_add',
        'impurity_to_add', 'status', 'reason',
      ]);
      const linesText = (rows: { weight: unknown; purity_mode: string; purity: unknown }[]) =>
        rows.map((l) => `${l.weight} g ${l.purity_mode} ${l.purity}`).join('; ');
      const oldLines = linesText(beforeLines);
      const newLines = linesText(result.lines.map((l) => ({
        weight: l.weight, purity_mode: l.purityMode, purity: l.purity,
      })));
      if (oldLines !== newLines) {
        await this.audit.log(client, {
          ...auditCtx, action: 'edit', fieldName: 'lines',
          oldValue: oldLines, newValue: newLines,
        });
      }
      const lines = await this.loadLines(client, user.companyId, [id]);
      return this.toRecord(after, lines.get(id) ?? []);
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    const branchId = this.gate(user, 'delete');
    const trimmed = vText(reason, 'Delete reason', { required: true, max: NOTE_MAX });
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `UPDATE cast_calculations
            SET deleted_at = now(), deleted_by = $4, delete_reason = $5,
                updated_at = now()
          WHERE id = $1 AND company_id = $2 AND branch_id = $3
            AND deleted_at IS NULL
          RETURNING id`,
        [id, user.companyId, branchId, user.employeeId, trimmed],
      );
      if (!res.rows[0]) throw new NotFoundException('Cast calculation not found');
      await this.audit.log(client, {
        ...this.ctx(user, branchId), entityId: id, action: 'delete', reason: trimmed,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    const branchId = this.gate(user, 'restore');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `UPDATE cast_calculations
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL,
                updated_at = now()
          WHERE id = $1 AND company_id = $2 AND branch_id = $3
            AND deleted_at IS NOT NULL
          RETURNING id`,
        [id, user.companyId, branchId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted cast calculation not found');
      await this.audit.log(client, {
        ...this.ctx(user, branchId), entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }

  /** Export data: ALL records matching the criteria (no criteria =
   *  all), same branch/company scope and rights as the list — export
   *  never widens access (owner rule 39). */
  async export(user: AuthedUser, filter: { search?: string; deleted?: boolean } = {}) {
    const branchId = this.gate(user, 'export');
    const clause = this.filterClause(filter.search, filter.deleted);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.*, b.name AS branch_name, e.full_name AS employee_name
           FROM cast_calculations c
           LEFT JOIN branches b ON b.id = c.branch_id AND b.company_id = c.company_id
           LEFT JOIN employees e ON e.id = c.employee_id AND e.company_id = c.company_id
          WHERE ${clause.sql}
          ORDER BY c.created_at DESC, c.id DESC`,
        clause.params(user.companyId, branchId),
      );
      const lines = await this.loadLines(client, user.companyId, res.rows.map((r: any) => r.id));
      return { items: res.rows.map((row: any) => this.toRecord(row, lines.get(row.id) ?? [])) };
    });
  }
}
