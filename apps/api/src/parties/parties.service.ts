import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { canUsePicker, hasRight, isManagementOnlyAccount, requireRight } from '../auth/rights';
import { vCnic, vDec, vMobile, vText } from '../common/validate';
import { OpeningsService } from '../openings/openings.service';
import {
  PARTY_FLAGS, PartyFlag, cleanTypeIds, partyTypeNames,
  syncPartyTypesFromFlags, syncPartyTypesFromIds,
} from './party-types.service';

const EDITABLE = ['name', 'mobile', 'cnic', 'address', 'is_customer', 'is_vendor', 'is_refiner', 'is_bullion_dealer'];

// Party Types (owner, 16 Dec 2026): every party row carries its live
// type ids/names alongside the legacy flags, which stay synced from
// the system types (see party-types.service).
const TYPE_IDS_SQL = `COALESCE((SELECT array_agg(pt.id ORDER BY pt.name)
             FROM party_party_types ppt
             JOIN party_types pt ON pt.id = ppt.party_type_id AND pt.company_id = ppt.company_id AND pt.deleted_at IS NULL
            WHERE ppt.party_id = p.id AND ppt.company_id = p.company_id), '{}'::uuid[]) AS type_ids`;
const TYPE_NAMES_SQL = `COALESCE((SELECT array_agg(pt.name ORDER BY pt.name)
             FROM party_party_types ppt
             JOIN party_types pt ON pt.id = ppt.party_type_id AND pt.company_id = ppt.company_id AND pt.deleted_at IS NULL
            WHERE ppt.party_id = p.id AND ppt.company_id = p.company_id), '{}'::text[]) AS type_names`;

/**
 * The ONE unified Party master (spec section 9.4, decision 18): role flags in
 * any combination, ONE gold + ONE cash balance. Balances are never edited
 * here — they move only through documents via the posting path (build rule 1).
 * Deletes are soft, with a mandatory reason, and restore re-activates the
 * record (spec section 11).
 * Tenant isolation: every query carries an explicit company_id predicate
 * (RLS is enabled, not FORCEd, and the app connects as table owner, so RLS
 * alone does not scope anything — see company-admin).
 */
@Injectable()
export class PartiesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly openings: OpeningsService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable: 'parties',
    };
  }

  async list(user: AuthedUser, search = '', limit = 50, offset = 0, deleted = false, picker = false) {
    if (picker) {
      if (!canUsePicker(user, 'parties.view')) throw new ForbiddenException('Missing right: parties.view');
      return this.db.withTenant(user.companyId, async (client) => {
        const res = await client.query(
          `SELECT p.id, p.name, p.mobile, p.is_customer, p.is_vendor, p.is_refiner, p.is_bullion_dealer,
                  ${TYPE_IDS_SQL}, ${TYPE_NAMES_SQL}
             FROM parties p
            WHERE p.company_id = $4 AND p.deleted_at IS NULL
              AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.mobile ILIKE '%' || $1 || '%')
            ORDER BY p.name LIMIT $2 OFFSET $3`,
          [search, limit, offset, user.companyId]);
        return res.rows;
      });
    }
    if (!user.isPlatform && !isManagementOnlyAccount(user) && !hasRight(user, 'parties.view')) throw new ForbiddenException('Missing right: parties.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, p.mobile, p.cnic, p.address,
                p.is_customer, p.is_vendor, p.is_refiner, p.is_bullion_dealer,
                ${TYPE_IDS_SQL}, ${TYPE_NAMES_SQL},
                p.deleted_at, p.delete_reason,
                COALESCE(b.gold_balance, 0) AS gold_balance, COALESCE(b.amount_balance, 0) AS amount_balance
           FROM parties p
           LEFT JOIN party_balances b ON b.party_id = p.id AND b.company_id = p.company_id
          WHERE p.company_id = $5
            AND (CASE WHEN $4 THEN p.deleted_at IS NOT NULL ELSE p.deleted_at IS NULL END)
            AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.mobile ILIKE '%' || $1 || '%')
          ORDER BY p.name
          LIMIT $2 OFFSET $3`,
        [search, limit, offset, deleted, user.companyId],
      );
      return res.rows;
    });
  }

  /** Single selected party balance preview for transaction pages. */
  async balancePreview(user: AuthedUser, id: string) {
    if (!canUsePicker(user, 'parties.view')) throw new ForbiddenException('Missing right: parties.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, COALESCE(b.gold_balance,0) AS gold_balance, COALESCE(b.amount_balance,0) AS amount_balance
           FROM parties p LEFT JOIN party_balances b ON b.party_id=p.id AND b.company_id=p.company_id
          WHERE p.id=$1 AND p.company_id=$2 AND p.deleted_at IS NULL`, [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Party not found');
      return res.rows[0];
    });
  }

  /**
   * Whole-set summary for the Existing-tab strip (11 Dec 2026): the list
   * is capped, so totals are aggregated server-side over every live party
   * in the tenant. Positive balance = party owes the shop (receivable);
   * payable is the absolute value of the negative side. Gold and amount
   * are summed independently, matching the strip's two-figure cards.
   */
  async summary(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT COUNT(*) FILTER (WHERE p.deleted_at IS NULL)::int AS total,
                COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.is_customer)::int AS customers,
                COUNT(*) FILTER (WHERE p.deleted_at IS NULL AND p.is_vendor)::int AS vendors,
                COUNT(*) FILTER (WHERE p.deleted_at IS NOT NULL)::int AS deleted,
                COALESCE(SUM(b.gold_balance) FILTER (WHERE p.deleted_at IS NULL AND b.gold_balance > 0), 0) AS receivable_gold,
                COALESCE(SUM(b.amount_balance) FILTER (WHERE p.deleted_at IS NULL AND b.amount_balance > 0), 0) AS receivable_amount,
                COALESCE(-SUM(b.gold_balance) FILTER (WHERE p.deleted_at IS NULL AND b.gold_balance < 0), 0) AS payable_gold,
                COALESCE(-SUM(b.amount_balance) FILTER (WHERE p.deleted_at IS NULL AND b.amount_balance < 0), 0) AS payable_amount
           FROM parties p
           LEFT JOIN party_balances b ON b.party_id = p.id AND b.company_id = p.company_id
          WHERE p.company_id = $1`,
        [user.companyId],
      );
      return res.rows[0];
    });
  }

  /** REQ-125 master checks: name required/<=80, mobile + CNIC formats. */
  private validateParty(dto: Record<string, any>, partial: boolean) {
    if (!partial || dto.name !== undefined) vText(dto.name, 'Name', { required: true, max: 80 });
    if (dto.mobile !== undefined) dto.mobile = vMobile(dto.mobile, 'Mobile');
    if (dto.cnic !== undefined) dto.cnic = vCnic(dto.cnic, 'CNIC');
  }

  async create(user: AuthedUser, dto: Record<string, any>) {
    requireRight(user, 'parties.manage');
    this.validateParty(dto, false);
    // Party Types: type_ids present = join set to exactly those and
    // flags synced from their system_keys; absent = legacy flags
    // drive the system-type joins.
    const typeIds = dto.type_ids === undefined ? undefined : cleanTypeIds(dto.type_ids);
    // REQ-150: optional opening balance entered on the party form itself.
    // Magnitudes are typed positive; the direction option signs them
    // (party_owes = positive, the shop takes from him; we_owe = negative).
    const opening = dto.opening as { gold?: string; amount?: string; direction?: string } | undefined;
    let openingGold = '0';
    let openingAmount = '0';
    if (opening && ((opening.gold ?? '').trim() !== '' || (opening.amount ?? '').trim() !== '')) {
      requireRight(user, 'opening_balances.post');
      openingGold = vDec(opening.gold ?? '0', 'Opening gold');
      openingAmount = vDec(opening.amount ?? '0', 'Opening amount');
      if (Number(openingGold) < 0 || Number(openingAmount) < 0) {
        throw new BadRequestException('Opening gold and amount are entered as positive figures — use the direction option for who owes whom.');
      }
    }
    const hasOpening = Number(openingGold) !== 0 || Number(openingAmount) !== 0;
    if (hasOpening && !user.branchId) {
      throw new BadRequestException('Your account is not assigned to a branch — set this opening balance from the Openings page instead.');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      if (hasOpening) {
        const branch = await client.query(
          'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
          [user.branchId, user.companyId],
        );
        if (!branch.rows[0]) throw new NotFoundException('Branch not found');
      }
      const res = await client.query(
        `INSERT INTO parties (company_id, name, mobile, cnic, address, is_customer, is_vendor, is_refiner, is_bullion_dealer)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          user.companyId, dto.name, dto.mobile ?? null, dto.cnic ?? null, dto.address ?? null,
          !!dto.is_customer, !!dto.is_vendor, !!dto.is_refiner, !!dto.is_bullion_dealer,
        ],
      );
      const id: string = res.rows[0].id;
      await client.query('INSERT INTO party_balances (party_id, company_id) VALUES ($1,$2)', [id, user.companyId]);
      if (typeIds !== undefined) {
        const { flags } = await syncPartyTypesFromIds(client, user.companyId, id, typeIds);
        await client.query(
          `UPDATE parties SET is_customer = $2, is_vendor = $3, is_refiner = $4, is_bullion_dealer = $5
            WHERE id = $1 AND company_id = $6`,
          [id, flags.is_customer, flags.is_vendor, flags.is_refiner, flags.is_bullion_dealer, user.companyId],
        );
      } else if (PARTY_FLAGS.some((f) => dto[f] !== undefined)) {
        await syncPartyTypesFromFlags(client, user.companyId, id, {
          is_customer: !!dto.is_customer, is_vendor: !!dto.is_vendor,
          is_refiner: !!dto.is_refiner, is_bullion_dealer: !!dto.is_bullion_dealer,
        });
      }
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'create', newValue: dto.name });
      let openingDoc: { companyDocNo: string; branchSerialNo: string } | null = null;
      if (hasOpening) {
        const sign = opening!.direction === 'we_owe' ? -1 : 1;
        openingDoc = await this.openings.recordPartyOpening(client, user, {
          branchId: user.branchId!,
          partyId: id,
          gold: (Number(openingGold) * sign).toFixed(4),
          amount: (Number(openingAmount) * sign).toFixed(2),
          asOfDate: new Date().toISOString().slice(0, 10),
        });
      }
      return { id, openingDoc };
    });
  }

  async update(user: AuthedUser, id: string, dto: Record<string, any>) {
    requireRight(user, 'parties.manage');
    this.validateParty(dto, true);
    const typeIds = dto.type_ids === undefined ? undefined : cleanTypeIds(dto.type_ids);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Party not found');
      const fields = EDITABLE.filter((f) => dto[f] !== undefined);
      if (fields.length === 0 && typeIds === undefined) return { ok: true, changed: [] };
      const oldTypeNames = await partyTypeNames(client, user.companyId, id);
      if (fields.length > 0) {
        const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
        await client.query(
          `UPDATE parties SET ${sets} WHERE id = $1 AND company_id = $${fields.length + 2}`,
          [id, ...fields.map((f) => dto[f]), user.companyId],
        );
      }
      const changed = [...fields];
      if (typeIds !== undefined) {
        // Join becomes exactly type_ids; flags follow the system
        // types chosen (any flag values sent alongside are ignored).
        const { flags } = await syncPartyTypesFromIds(client, user.companyId, id, typeIds);
        await client.query(
          `UPDATE parties SET is_customer = $2, is_vendor = $3, is_refiner = $4, is_bullion_dealer = $5
            WHERE id = $1 AND company_id = $6`,
          [id, flags.is_customer, flags.is_vendor, flags.is_refiner, flags.is_bullion_dealer, user.companyId],
        );
        for (const f of PARTY_FLAGS) if (!changed.includes(f)) changed.push(f);
        changed.push('type_ids');
      } else if (PARTY_FLAGS.some((f) => dto[f] !== undefined)) {
        // Legacy flags-only edit (incl. picker one-click enable
        // role): system joins follow the flags sent; custom joins
        // and unsent flags are left exactly as they are.
        const sent: Partial<Record<PartyFlag, boolean>> = {};
        for (const f of PARTY_FLAGS) if (dto[f] !== undefined) sent[f] = !!dto[f];
        await syncPartyTypesFromFlags(client, user.companyId, id, sent);
      }
      const after = await client.query('SELECT * FROM parties WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      await this.audit.logDiff(
        client, { ...this.ctx(user), entityId: id }, before.rows[0], after.rows[0],
        changed.filter((f) => f !== 'type_ids'),
      );
      const newTypeNames = await partyTypeNames(client, user.companyId, id);
      if (oldTypeNames.join(', ') !== newTypeNames.join(', ')) {
        await this.audit.log(client, {
          ...this.ctx(user), entityId: id, action: 'edit', fieldName: 'party_types',
          oldValue: oldTypeNames.join(', ') || null, newValue: newTypeNames.join(', ') || null,
        });
      }
      return { ok: true, changed };
    });
  }

  async softDelete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'parties.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE parties SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Party not found');
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'delete', reason });
      return { ok: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'parties.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE parties SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted party not found');
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  /** Per-record History view data (spec section 11.2). */
  async history(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT a.id, a.action, a.field_name, a.old_value, a.new_value, a.reason, a.created_at,
                e.full_name AS employee_name, d.label AS device_label, a.ip_address
           FROM audit_log a
           LEFT JOIN employees e ON e.id = a.employee_id AND e.company_id = a.company_id
           LEFT JOIN devices d ON d.id = a.device_id AND d.company_id = a.company_id
          WHERE a.entity_table = 'parties' AND a.entity_id = $1 AND a.company_id = $2
          ORDER BY a.created_at, a.id`,
        [id, user.companyId],
      );
      return res.rows;
    });
  }
}
