import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, isManagementOnlyAccount, requireRight } from '../auth/rights';
import { vText } from '../common/validate';

/**
 * Party Types master (owner, 16 Dec 2026): a proper separate page
 * (rights parties.types.<action>) over party_types + party_party_types
 * (migration 0059). The four standard types are SYSTEM types — seeded
 * per company, renameable, never deletable — and their system_key
 * keeps driving the legacy party role flags, which stay the synced
 * read model for balances, pickers, filters and reports. Custom types
 * carry no flag. PartiesService keeps join <-> flags in sync both
 * ways through the helpers below.
 * Tenant isolation: every query carries an explicit company_id
 * predicate (RLS is enabled, not FORCEd — see parties.service).
 */
export const STANDARD_PARTY_TYPES = [
  { system_key: 'customer', name: 'Customer', code: 'CUS', flag: 'is_customer' },
  { system_key: 'vendor', name: 'Vendor/Supplier', code: 'VEN', flag: 'is_vendor' },
  { system_key: 'refiner', name: 'Refiner', code: 'REF', flag: 'is_refiner' },
  { system_key: 'bullion_dealer', name: 'Bullion dealer', code: 'BUL', flag: 'is_bullion_dealer' },
] as const;

export type PartyFlag = (typeof STANDARD_PARTY_TYPES)[number]['flag'];
export const PARTY_FLAGS: PartyFlag[] = STANDARD_PARTY_TYPES.map((t) => t.flag);

const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Suggested unique code from a name: word initials for multi-word
 *  names (Scrap Dealer -> SD), first three letters for one word
 *  (Karigar -> KAR); a taken base gains the next free digit
 *  (KAR, KAR2, KAR3...). Taken comparison is case-insensitive. */
export function suggestPartyTypeCode(name: string, takenCodes: string[]): string {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  let base = words.length > 1
    ? words.map((w) => w[0]).join('').slice(0, 10)
    : (words[0] ?? '').slice(0, 3);
  if (!base) base = 'TYPE';
  const taken = new Set(takenCodes.map((c) => c.trim().toUpperCase()));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Normalise + validate a typed code (stored upper-case). */
export function cleanPartyTypeCode(raw: unknown): string {
  const code = String(raw ?? '').trim().toUpperCase();
  if (!CODE_RE.test(code)) {
    throw new BadRequestException(
      'Code must be 1 to 20 characters: letters, numbers, hyphen or underscore, starting with a letter or number',
    );
  }
  return code;
}

/** Seed the standard four for one company (idempotent on system_key;
 *  a renamed standard type is never duplicated). Used by
 *  ModulesService.createCompany; migration 0059 does existing
 *  companies. */
export async function seedStandardPartyTypes(client: any, companyId: string): Promise<void> {
  for (const t of STANDARD_PARTY_TYPES) {
    await client.query(
      `INSERT INTO party_types (company_id, name, code, system_key, is_system)
       SELECT $1, $2, $3, $4, true
        WHERE NOT EXISTS (
          SELECT 1 FROM party_types WHERE company_id = $1 AND system_key = $4
        )`,
      [companyId, t.name, t.code, t.system_key],
    );
  }
}

/** Validate a type_ids payload: array of uuid strings, de-duplicated. */
export function cleanTypeIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string' || !UUID_RE.test(v))) {
    throw new BadRequestException('Party types must be a list of party type ids');
  }
  return [...new Set(raw as string[])];
}

/**
 * type_ids present on party create/update: the join becomes exactly
 * those types (each must be live and in the caller's company) and the
 * four role flags are synced from the system_key of the chosen
 * types. Returns the flag set + chosen names (for audit).
 */
export async function syncPartyTypesFromIds(
  client: any, companyId: string, partyId: string, typeIds: string[],
): Promise<{ flags: Record<PartyFlag, boolean>; names: string[] }> {
  let rows: any[] = [];
  if (typeIds.length > 0) {
    const res = await client.query(
      `SELECT id, name, system_key FROM party_types
        WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`,
      [companyId, typeIds],
    );
    rows = res.rows;
    if (rows.length !== typeIds.length) {
      throw new BadRequestException('One or more party types were not found — refresh the list and try again');
    }
  }
  await client.query(
    'DELETE FROM party_party_types WHERE party_id = $1 AND company_id = $2',
    [partyId, companyId],
  );
  for (const row of rows) {
    await client.query(
      'INSERT INTO party_party_types (party_id, party_type_id, company_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
      [partyId, row.id, companyId],
    );
  }
  const chosenKeys = new Set(rows.map((r) => r.system_key).filter(Boolean));
  const flags = Object.fromEntries(
    STANDARD_PARTY_TYPES.map((t) => [t.flag, chosenKeys.has(t.system_key)]),
  ) as Record<PartyFlag, boolean>;
  return { flags, names: rows.map((r) => r.name).sort() };
}

/**
 * Legacy path — type_ids absent but role flags present (old clients,
 * picker one-click "enable role"): the SYSTEM-type joins are synced
 * from the flags; custom-type joins are left exactly as they are, so
 * a legacy edit can never wipe custom types it does not know about.
 * Flags not present in the payload keep their current join state.
 */
export async function syncPartyTypesFromFlags(
  client: any, companyId: string, partyId: string,
  flags: Partial<Record<PartyFlag, boolean>>,
): Promise<void> {
  for (const t of STANDARD_PARTY_TYPES) {
    if (flags[t.flag] === undefined) continue;
    if (flags[t.flag]) {
      await client.query(
        `INSERT INTO party_party_types (party_id, party_type_id, company_id)
         SELECT $1, pt.id, $2 FROM party_types pt
          WHERE pt.company_id = $2 AND pt.system_key = $3 AND pt.deleted_at IS NULL
         ON CONFLICT DO NOTHING`,
        [partyId, companyId, t.system_key],
      );
    } else {
      await client.query(
        `DELETE FROM party_party_types ppt
          USING party_types pt
          WHERE ppt.party_id = $1 AND ppt.company_id = $2
            AND pt.id = ppt.party_type_id AND pt.company_id = $2
            AND pt.system_key = $3`,
        [partyId, companyId, t.system_key],
      );
    }
  }
}

/** Current type names of a party (live types, name order) — audit. */
export async function partyTypeNames(client: any, companyId: string, partyId: string): Promise<string[]> {
  const res = await client.query(
    `SELECT pt.name FROM party_party_types ppt
       JOIN party_types pt ON pt.id = ppt.party_type_id AND pt.company_id = ppt.company_id
      WHERE ppt.party_id = $1 AND ppt.company_id = $2 AND pt.deleted_at IS NULL
      ORDER BY pt.name`,
    [partyId, companyId],
  );
  return res.rows.map((r: any) => r.name);
}

@Injectable()
export class PartyTypesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable: 'party_types',
    };
  }

  /**
   * Live list doubles as the party-form picker: readable with
   * parties.view / parties.manage alone (rights.ts picker exception),
   * so the party form loads types without the Party Types grant. The
   * deleted list is Party Types management and needs
   * parties.types.view. Owner viewing stands (management-only).
   */
  async list(user: AuthedUser, search = '', deleted = false) {
    if (!user.isPlatform && !isManagementOnlyAccount(user)) {
      const allowed = deleted
        ? hasRight(user, 'parties.types.view')
        : hasRight(user, 'parties.types.view') || hasRight(user, 'parties.view') || hasRight(user, 'parties.manage');
      if (!allowed) throw new ForbiddenException('Missing right: parties.types.view');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT t.id, t.name, t.code, t.system_key, t.is_system,
                COUNT(p.id)::int AS party_count, t.deleted_at, t.delete_reason
           FROM party_types t
           LEFT JOIN party_party_types ppt
             ON ppt.party_type_id = t.id AND ppt.company_id = t.company_id
           LEFT JOIN parties p
             ON p.id = ppt.party_id AND p.company_id = t.company_id AND p.deleted_at IS NULL
          WHERE t.company_id = $3
            AND (CASE WHEN $2 THEN t.deleted_at IS NOT NULL ELSE t.deleted_at IS NULL END)
            AND ($1 = '' OR t.name ILIKE '%' || $1 || '%' OR t.code ILIKE '%' || $1 || '%')
          GROUP BY t.id
          ORDER BY t.is_system DESC, t.name`,
        [search, deleted, user.companyId],
      );
      return res.rows;
    });
  }

  /** Whole-set summary for the Existing-tab strip. */
  async summary(user: AuthedUser) {
    if (!user.isPlatform && !isManagementOnlyAccount(user) && !hasRight(user, 'parties.types.view')) {
      throw new ForbiddenException('Missing right: parties.types.view');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS total,
                COUNT(*) FILTER (WHERE deleted_at IS NULL AND NOT is_system)::int AS custom,
                COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted,
                (SELECT COUNT(DISTINCT t.id)::int
                   FROM party_types t
                   JOIN party_party_types ppt
                     ON ppt.party_type_id = t.id AND ppt.company_id = t.company_id
                   JOIN parties p
                     ON p.id = ppt.party_id AND p.company_id = t.company_id AND p.deleted_at IS NULL
                  WHERE t.company_id = $1 AND t.deleted_at IS NULL) AS in_use
           FROM party_types
          WHERE company_id = $1`,
        [user.companyId],
      );
      return res.rows[0];
    });
  }

  /** Duplicate live name/code check with a message naming the holder. */
  private async assertNoDuplicate(
    client: any, companyId: string, name: string, code: string, excludeId: string | null,
  ): Promise<void> {
    const dup = await client.query(
      `SELECT name, code FROM party_types
        WHERE company_id = $1 AND deleted_at IS NULL
          AND ($4::uuid IS NULL OR id <> $4::uuid)
          AND (lower(name) = lower($2) OR lower(code) = lower($3))
        LIMIT 1`,
      [companyId, name, code, excludeId],
    );
    const row = dup.rows[0];
    if (!row) return;
    if (String(row.name).toLowerCase() === name.toLowerCase()) {
      throw new ConflictException(`Party type "${name}" already exists`);
    }
    throw new ConflictException(`Code "${code}" is already used by party type "${row.name}"`);
  }

  async create(user: AuthedUser, dto: { name?: string; code?: string | null }) {
    requireRight(user, 'parties.types.add');
    const name = vText(dto?.name, 'Name', { required: true, max: 80 });
    return this.db.withTenant(user.companyId, async (client) => {
      // Serialise code allocation + duplicate check for this company.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `party-type-code:${user.companyId}`,
      ]);
      let code: string;
      if (dto?.code !== undefined && dto?.code !== null && String(dto.code).trim() !== '') {
        code = cleanPartyTypeCode(dto.code);
      } else {
        const taken = await client.query(
          'SELECT code FROM party_types WHERE company_id = $1 AND deleted_at IS NULL',
          [user.companyId],
        );
        code = suggestPartyTypeCode(name, taken.rows.map((r: any) => r.code));
      }
      await this.assertNoDuplicate(client, user.companyId, name, code, null);
      const res = await client.query(
        `INSERT INTO party_types (company_id, name, code) VALUES ($1,$2,$3) RETURNING id`,
        [user.companyId, name, code],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'create', newValue: `${name} [${code}]` });
      return { id, code };
    });
  }

  /** Rename / recode. System types may be renamed and recoded;
   *  system_key and is_system are immutable (never read from dto).
   *  A blank code regenerates the suggested unique code. */
  async update(user: AuthedUser, id: string, dto: { name?: string; code?: string | null }) {
    requireRight(user, 'parties.types.edit');
    if (dto?.name === undefined && dto?.code === undefined) {
      throw new BadRequestException('Nothing to update — send a name and/or code');
    }
    const name = dto?.name === undefined ? undefined : vText(dto.name, 'Name', { required: true, max: 80 });
    return this.db.withTenant(user.companyId, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `party-type-code:${user.companyId}`,
      ]);
      const before = await client.query(
        'SELECT * FROM party_types WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [id, user.companyId],
      );
      if (!before.rows[0]) throw new NotFoundException('Party type not found');
      const nextName = name ?? before.rows[0].name;
      let nextCode: string;
      if (dto?.code === undefined) {
        nextCode = before.rows[0].code;
      } else if (dto.code !== null && String(dto.code).trim() !== '') {
        nextCode = cleanPartyTypeCode(dto.code);
      } else {
        const taken = await client.query(
          'SELECT code FROM party_types WHERE company_id = $1 AND deleted_at IS NULL AND id <> $2',
          [user.companyId, id],
        );
        nextCode = suggestPartyTypeCode(nextName, taken.rows.map((r: any) => r.code));
      }
      await this.assertNoDuplicate(client, user.companyId, nextName, nextCode, id);
      await client.query(
        'UPDATE party_types SET name = $2, code = $3, updated_at = now() WHERE id = $1 AND company_id = $4',
        [id, nextName, nextCode, user.companyId],
      );
      const after = await client.query(
        'SELECT * FROM party_types WHERE id = $1 AND company_id = $2',
        [id, user.companyId],
      );
      await this.audit.logDiff(client, { ...this.ctx(user), entityId: id }, before.rows[0], after.rows[0], ['name', 'code']);
      return { ok: true };
    });
  }

  async softDelete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'parties.types.delete');
    const cleanReason = vText(reason, 'Reason', { required: true, max: 500 });
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query(
        'SELECT name, is_system FROM party_types WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [id, user.companyId],
      );
      if (!existing.rows[0]) throw new NotFoundException('Party type not found');
      if (existing.rows[0].is_system) {
        throw new ConflictException(
          `"${existing.rows[0].name}" is a standard party type and cannot be deleted. Rename it if your business uses a different word.`,
        );
      }
      const inUse = await client.query(
        `SELECT COUNT(*)::int AS n FROM party_party_types ppt
           JOIN parties p ON p.id = ppt.party_id AND p.company_id = ppt.company_id AND p.deleted_at IS NULL
          WHERE ppt.party_type_id = $1 AND ppt.company_id = $2`,
        [id, user.companyId],
      );
      const count = Number(inUse.rows[0]?.n ?? 0);
      if (count > 0) {
        throw new ConflictException(
          `Party type "${existing.rows[0].name}" is used by ${count} ${count === 1 ? 'party' : 'parties'}. Remove it from ${count === 1 ? 'that party' : 'those parties'} before deleting it.`,
        );
      }
      const res = await client.query(
        'UPDATE party_types SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now() WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, cleanReason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Party type not found');
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'delete', reason: cleanReason });
      return { ok: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'parties.types.restore');
    return this.db.withTenant(user.companyId, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `party-type-code:${user.companyId}`,
      ]);
      const existing = await client.query(
        'SELECT name, code FROM party_types WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL',
        [id, user.companyId],
      );
      if (!existing.rows[0]) throw new NotFoundException('Deleted party type not found');
      // Name/code may have been reused while deleted — refuse clearly
      // instead of surfacing the unique-index error.
      await this.assertNoDuplicate(client, user.companyId, existing.rows[0].name, existing.rows[0].code, id);
      const res = await client.query(
        'UPDATE party_types SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now() WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted party type not found');
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  /** Per-record History view data (spec section 11.2). */
  async history(user: AuthedUser, id: string) {
    if (!user.isPlatform && !isManagementOnlyAccount(user) && !hasRight(user, 'parties.types.view')) {
      throw new ForbiddenException('Missing right: parties.types.view');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT a.id, a.action, a.field_name, a.old_value, a.new_value, a.reason, a.created_at,
                e.full_name AS employee_name, d.label AS device_label, a.ip_address
           FROM audit_log a
           LEFT JOIN employees e ON e.id = a.employee_id AND e.company_id = a.company_id
           LEFT JOIN devices d ON d.id = a.device_id AND d.company_id = a.company_id
          WHERE a.entity_table = 'party_types' AND a.entity_id = $1 AND a.company_id = $2
          ORDER BY a.created_at, a.id`,
        [id, user.companyId],
      );
      return res.rows;
    });
  }
}
