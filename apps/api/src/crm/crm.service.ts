import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { renderTemplate } from '../printing/template.util';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { vEmail, vMobile } from '../common/validate';

/**
 * CRM Reminders (spec section 9.9). Everything is generated from data the
 * system already holds. Sending goes through one provider-independent
 * method: until a company connects its own WhatsApp/SMS provider (an open
 * item in spec section 13), messages are rendered, logged on the customer's
 * record and marked 'queued' — never silently dropped, never sent to
 * another company's customers.
 */
@Injectable()
export class CrmService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  private ctx(user: AuthedUser, table: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: table,
    };
  }

  // ---------------- Templates ----------------
  async saveTemplate(user: AuthedUser, dto: { kind: string; body: string }) {
    requireRight(user, 'crm.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `INSERT INTO crm_templates (company_id, kind, body, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [user.companyId, dto.kind, dto.body, user.employeeId]);
      await this.audit.log(client, { ...this.ctx(user, 'crm_templates'), entityId: res.rows[0].id, action: 'create', newValue: dto.kind });
      return { id: res.rows[0].id };
    });
  }

  async listTemplates(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'SELECT * FROM crm_templates WHERE company_id = $1 AND deleted_at IS NULL ORDER BY kind, created_at DESC',
        [user.companyId]);
      return res.rows;
    });
  }

  /** Switch a template version on/off (TX.8 follow-up). The send path uses
   * the newest ACTIVE version per kind, so deactivating the newest falls
   * back to the previous active version — exactly the versioning semantics
   * the page describes. */
  async setTemplateActive(user: AuthedUser, id: string, isActive: boolean) {
    requireRight(user, 'crm.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE crm_templates SET is_active = $2 WHERE id = $1 AND company_id = $3 AND deleted_at IS NULL RETURNING id',
        [id, isActive, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Template not found');
      await this.audit.log(client, { ...this.ctx(user, 'crm_templates'), entityId: id, action: 'edit', newValue: `is_active=${isActive}` });
      return { id, isActive };
    });
  }

  private async templateBody(client: any, user: AuthedUser, kind: string): Promise<string> {
    // Template selection is company-scoped: another company's newest active
    // template for the kind must never be rendered for this company.
    const res = await client.query(
      `SELECT body FROM crm_templates
        WHERE kind = $1 AND company_id = $2 AND is_active = true AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`, [kind, user.companyId]);
    if (!res.rows[0]) throw new BadRequestException(`No active CRM template for ${kind} — create one first`);
    return res.rows[0].body;
  }

  // ---------------- Sending (provider-independent) ----------------
  async send(user: AuthedUser, dto: { partyId?: string; recipient?: string; channel: string; templateKind: string; context?: Record<string, any> }) {
    requireRight(user, 'crm.send');
    return this.db.withTenant(user.companyId, async (client) => {
      const company = await client.query('SELECT name FROM companies WHERE id = $1', [user.companyId]);
      let party: any = null;
      if (dto.partyId) {
        const res = await client.query(
          `SELECT p.*, COALESCE(b.gold_balance,0) AS gold_balance, COALESCE(b.amount_balance,0) AS amount_balance
             FROM parties p
             LEFT JOIN party_balances b ON b.party_id = p.id AND b.company_id = $2
            WHERE p.id = $1 AND p.company_id = $2 AND p.deleted_at IS NULL`,
          [dto.partyId, user.companyId]);
        if (!res.rows[0]) throw new NotFoundException('Party not found');
        party = res.rows[0];
      }
      const rawRecipient = dto.recipient ?? party?.mobile;
      if (!rawRecipient) throw new BadRequestException('No recipient number/address');
      const recipient = dto.channel === 'email'
        ? vEmail(rawRecipient, 'Recipient email')
        : vMobile(rawRecipient, 'Recipient mobile');
      const body = renderTemplate(await this.templateBody(client, user, dto.templateKind), {
        company_name: company.rows[0].name,
        name: party?.name, gold_balance: party?.gold_balance, amount_balance: party?.amount_balance,
        ...(dto.context ?? {}),
      });
      const log = await client.query(
        `INSERT INTO message_log (company_id, party_id, recipient, channel, template_kind, body, status, sent_by)
         VALUES ($1,$2,$3,$4,$5,$6,'queued',$7) RETURNING id`,
        [user.companyId, dto.partyId ?? null, recipient, dto.channel, dto.templateKind, body, user.employeeId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'message_log'), entityId: log.rows[0].id, action: 'create',
        newValue: `${dto.channel} ${dto.templateKind} to ${recipient} (queued — no provider connected)`,
      });
      return { id: log.rows[0].id, status: 'queued', body };
    });
  }

  async messageLog(user: AuthedUser, partyId?: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT * FROM message_log
          WHERE company_id = $2 AND ($1::uuid IS NULL OR party_id = $1)
          ORDER BY created_at DESC LIMIT 10000`, [partyId ?? null, user.companyId]);
      return res.rows;
    });
  }

  // ---------------- Worklists ----------------
  /** Balance follow-ups: parties whose balance has been sitting unchanged
   *  for at least `days` days (last ledger movement at or before the cutoff). */
  async followups(user: AuthedUser, days: number) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, p.mobile, b.gold_balance, b.amount_balance,
                (SELECT MAX(doc_date) FROM party_ledger_entries e
                  WHERE e.party_id = p.id AND e.company_id = $2) AS last_movement
           FROM parties p
           JOIN party_balances b ON b.party_id = p.id AND b.company_id = $2
          WHERE p.company_id = $2 AND p.deleted_at IS NULL
            AND (b.gold_balance <> 0 OR b.amount_balance <> 0)
            AND COALESCE((SELECT MAX(doc_date) FROM party_ledger_entries e
                           WHERE e.party_id = p.id AND e.company_id = $2),
                         CURRENT_DATE) <= CURRENT_DATE - $1::int
          ORDER BY last_movement NULLS FIRST, p.name`, [days, user.companyId]);
      return res.rows;
    });
  }

  /** Occasions: birthdays and anniversaries falling on the given date. */
  async occasions(user: AuthedUser, date: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT id, name, mobile, 'birthday' AS occasion FROM parties
          WHERE company_id = $2 AND deleted_at IS NULL AND birthday IS NOT NULL
            AND TO_CHAR(birthday, 'MM-DD') = TO_CHAR($1::date, 'MM-DD')
         UNION ALL
         SELECT id, name, mobile, 'anniversary' AS occasion FROM parties
          WHERE company_id = $2 AND deleted_at IS NULL AND anniversary IS NOT NULL
            AND TO_CHAR(anniversary, 'MM-DD') = TO_CHAR($1::date, 'MM-DD')
          ORDER BY name`, [date, user.companyId]);
      return res.rows;
    });
  }

  /** One-click Ready notification from a job screen (spec 9.9). */
  async notifyReady(user: AuthedUser, dto: { kind: 'repair' | 'order'; docId: string; channel: string }) {
    return this.db.withTenant(user.companyId, async (client) => {
      const table = dto.kind === 'repair' ? 'repair_documents' : 'jewellery_order_documents';
      const res = await client.query(
        `SELECT party_id, company_doc_no FROM ${table}
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [dto.docId, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Document not found');
      return this.send(user, {
        partyId: res.rows[0].party_id, channel: dto.channel,
        templateKind: dto.kind === 'repair' ? 'repair_ready' : 'order_ready',
        context: { doc_no: res.rows[0].company_doc_no },
      });
    });
  }

  /** Owner daily summary data (spec 9.9): the figures the summary message is
   *  built from — sales, purchases, receipts, payments, cash/gold in hand. */
  async ownerSummary(user: AuthedUser, branchId: string, date: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const totals = async (sql: string) =>
        (await client.query(sql, [branchId, date, user.companyId])).rows[0];
      const sales = await totals(
        `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amount FROM sales_documents
          WHERE branch_id = $1 AND company_id = $3 AND doc_date = $2::date AND status = 'posted' AND deleted_at IS NULL`);
      const purchases = await totals(
        `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amount FROM old_gold_purchase_documents
          WHERE branch_id = $1 AND company_id = $3 AND doc_date = $2::date AND status = 'posted' AND deleted_at IS NULL`);
      const receipts = await totals(
        `SELECT COUNT(*) AS n, COALESCE(SUM(posted_amount_delta),0) AS amount_delta FROM gold_cash_documents
          WHERE branch_id = $1 AND company_id = $3 AND doc_date = $2::date AND status = 'posted' AND kind = 'receive' AND deleted_at IS NULL`);
      const payments = await totals(
        `SELECT COUNT(*) AS n, COALESCE(SUM(posted_amount_delta),0) AS amount_delta FROM gold_cash_documents
          WHERE branch_id = $1 AND company_id = $3 AND doc_date = $2::date AND status = 'posted' AND kind = 'payment' AND deleted_at IS NULL`);
      const inHand = await client.query(
        `SELECT COALESCE(SUM(s.opening_cash + COALESCE(m.cash_sum,0)),0) AS cash,
                COALESCE(SUM(s.opening_gold + COALESCE(m.gold_sum,0)),0) AS gold
           FROM counter_sessions s
           LEFT JOIN (SELECT session_id, SUM(amount_delta) AS cash_sum, SUM(gold_delta) AS gold_sum
                        FROM counter_movements WHERE company_id = $2 GROUP BY session_id) m ON m.session_id = s.id
          WHERE s.branch_id = $1 AND s.company_id = $2 AND s.closed_at IS NULL`,
        [branchId, user.companyId]);
      return { branchId, date, sales, purchases, receipts, payments, cashInHand: inHand.rows[0] };
    });
  }
}
