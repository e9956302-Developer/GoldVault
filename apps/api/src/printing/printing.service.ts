import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../attachments/storage.service';
import { isPrintPaper, renderTemplate, wrapDocument, PrintPaper } from './template.util';
import {
  buildPrintFooter, buildPrintHeader, formatGeneratedAt, frameInfoFromRecord, printFrameCss,
} from './print-frame';
import { SAMPLE_TEMPLATES } from './sample-templates';
import { dAdd, dSub } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { requireRight } from '../auth/rights';
import { planFlagEnabled } from '../subscriptions/plan-flags';
import { loadVisitEntries } from '../visits/visit-entries';

/**
 * Printing (spec section 10): per-company HTML/CSS templates over fixed
 * voucher data. Resolution order: the company's own active template for the
 * document type, else the platform default (company_id NULL). Tenant
 * isolation is explicit in every query (RLS is ENABLEd, not FORCEd, and the
 * app connects as table owner): templates are the caller's own plus the
 * platform defaults, mutations touch own templates only, and voucher /
 * payslip data is gated on the caller's company. PDF rendering
 * uses headless Chromium (puppeteer-core) when CHROMIUM_PATH is configured
 * on the host; HTML is always available.
 */
interface VoucherCfg {
  head: string; lines?: string; linesFk?: string;
  /** Head has party_id (default true; workshop heads carry a karigar instead). */
  party?: boolean;
  /** Head has karigar_employee_id / karigar_party_id (workshop job only). */
  karigar?: boolean;
  /** Branch source: head.branch_id (default), or the parent workshop job. */
  branchViaJob?: boolean;
  /** How a line names its product: direct product_id (default), via the
   *  sold stock item (sales), or not at all (old-gold lines). */
  linesProduct?: 'direct' | 'stock_item' | null;
  /** Right that gates viewing/printing this family (same as page view). */
  right: string;
  /** Branch column on head when not branch_id (inter-branch: from_branch). */
  branchCol?: string;
  /** Extra named joins (expense type, from/to branch/counter, target). */
  extraSelect?: string; extraJoins?: string;
  /** Second line set (stock conversion IN lines) exposed as in_lines. */
  inLines?: string;
}
const VOUCHER_TABLES: Record<string, VoucherCfg> = {
  gold_cast: { right: 'gold_cast.create', head: 'gold_cast_documents', lines: 'gold_cast_lines', linesFk: 'document_id' },
  gold_cast_jewellery: { right: 'gold_cast_jewellery.create', head: 'gold_cast_jewellery_documents', lines: 'gold_cast_jewellery_lines', linesFk: 'document_id' },
  jewellery_order: { right: 'jewellery_order.create', head: 'jewellery_order_documents', lines: 'jewellery_order_lines', linesFk: 'document_id' },
  jewellery_receive: { right: 'jewellery_receive.create', head: 'jewellery_receive_documents', lines: 'jewellery_receive_lines', linesFk: 'document_id' },
  // Direction grant checked after load (gold_cash.<kind>.print):
  // Receive and Payment are separate pages/grants (owner, 16 Dec 2026).
  gold_cash: { right: 'gold_cash.receive.print', head: 'gold_cash_documents' },
  old_gold_purchase: { right: 'old_gold_purchase.create', head: 'old_gold_purchase_documents', lines: 'old_gold_purchase_lines', linesFk: 'document_id', linesProduct: null },
  ready_made_sale: { right: 'ready_made_sales.create', head: 'sales_documents', lines: 'sales_lines', linesFk: 'document_id', linesProduct: 'stock_item' },
  repair_job: { right: 'repair_jobs.create', head: 'repair_documents' },
  workshop_job: { right: 'workshop.create', head: 'workshop_documents', lines: 'workshop_issue_lines', linesFk: 'document_id', party: false, karigar: true },
  workshop_return: { right: 'workshop.return', head: 'workshop_returns', lines: 'workshop_return_lines', linesFk: 'return_id', party: false, branchViaJob: true },
  melting: { right: 'melting_refining.create', head: 'melting_documents', lines: 'melting_issue_lines', linesFk: 'document_id' },
  expense: { right: 'expenses.create', head: 'expense_documents', party: false,
    extraSelect: 'et.name AS expense_type_name',
    extraJoins: 'LEFT JOIN expense_types et ON et.id = d.expense_type_id AND et.company_id = $2' },
  gold_expense: { right: 'expenses.create', head: 'gold_expense_documents', party: false,
    extraSelect: 'et.name AS expense_type_name',
    extraJoins: 'LEFT JOIN expense_types et ON et.id = d.expense_type_id AND et.company_id = $2' },
  gold_conversion: { right: 'gold_conversion.create', head: 'conversion_documents' },
  stock_conversion: { right: 'stock_conversion.create', head: 'stock_conversion_documents',
    lines: 'stock_conversion_lines', linesFk: 'document_id', inLines: 'stock_conversion_in_lines', party: false,
    extraSelect: 'tp.name AS target_product_name',
    extraJoins: 'LEFT JOIN products tp ON tp.id = d.target_product_id AND tp.company_id = $2' },
  inter_branch_transfer: { right: 'inter_branch_transfer.create', head: 'transfer_documents',
    lines: 'transfer_lines', linesFk: 'document_id', party: false, branchCol: 'from_branch_id',
    extraSelect: 'fb.name AS from_branch_name, tb.name AS to_branch_name',
    extraJoins: 'LEFT JOIN branches fb ON fb.id = d.from_branch_id AND fb.company_id = $2 LEFT JOIN branches tb ON tb.id = d.to_branch_id AND tb.company_id = $2' },
  counter_transfer: { right: 'counter_transfer.create', head: 'counter_transfer_documents', party: false,
    extraSelect: 'fc.name AS from_counter_name, tc.name AS to_counter_name',
    extraJoins: 'LEFT JOIN counter_sessions fs ON fs.id = d.from_session_id AND fs.company_id = $2 LEFT JOIN cash_counters fc ON fc.id = fs.counter_id AND fc.company_id = $2 LEFT JOIN counter_sessions ts ON ts.id = d.to_session_id AND ts.company_id = $2 LEFT JOIN cash_counters tc ON tc.id = ts.counter_id AND tc.company_id = $2' },
};

/** Print doc types the API serves (web print buttons key off these). */
export const PRINT_DOC_TYPES = [...Object.keys(VOUCHER_TABLES), 'payslip', 'visit_summary'];

@Injectable()
export class PrintingService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    // Optional so unit tests can construct the service without storage;
    // without it the frame simply omits the logo.
    @Optional() private readonly storage?: StorageService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'print_templates',
    };
  }

  // ---------------- Templates ----------------
  async listTemplates(user: AuthedUser, docType?: string, deleted = false, branchId?: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT t.*, b.name AS branch_name FROM print_templates t
           LEFT JOIN branches b ON b.id = t.branch_id AND b.company_id = t.company_id
          WHERE (t.company_id = $4 OR t.company_id IS NULL)
           AND ($2::boolean AND t.deleted_at IS NOT NULL OR NOT $2::boolean AND t.deleted_at IS NULL)
           AND ($1::text IS NULL OR t.doc_type = $1)
           AND ($3::uuid IS NULL OR t.branch_id = $3)
          ORDER BY t.doc_type, t.company_id NULLS LAST, t.created_at DESC`,
        [docType ?? null, deleted, branchId ?? null, user.companyId]);
      return res.rows;
    });
  }

  /** Restore sample design (REQ-138): replace a BRANCH template's content
   *  with the registered sample for its doc_type. The row and its name are
   *  kept; the action is audit-logged. Impossible on company-wide or
   *  platform templates by construction. */
  async restoreSampleTemplate(user: AuthedUser, id: string) {
    requireRight(user, 'reports.templates');
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query(
        'SELECT * FROM print_templates WHERE id = $1 AND (company_id = $2 OR company_id IS NULL) AND deleted_at IS NULL',
        [id, user.companyId]);
      const row = existing.rows[0];
      if (!row) throw new NotFoundException('Template not found');
      if (row.company_id !== user.companyId) throw new BadRequestException('Only your own company templates can be changed');
      if (!row.branch_id) throw new BadRequestException('Restore sample design applies to branch templates only');
      const sample = SAMPLE_TEMPLATES[row.doc_type];
      if (!sample) throw new BadRequestException(`No sample design is registered for ${row.doc_type}`);
      await client.query(
        'UPDATE print_templates SET html_body = $2, css = $3, paper_size = $4, updated_at = now() WHERE id = $1 AND company_id = $5',
        [id, sample.htmlBody, sample.css, sample.paperSize, user.companyId]);
      await this.audit.log(client, { ...this.ctx(user), branchId: row.branch_id, entityId: id, action: 'restore_sample', newValue: `sample design for ${row.doc_type}` });
      return { id, restoredSample: true };
    });
  }

  /** Soft-delete a company template (DC.4 leftover, added with TX.8).
   * Platform defaults (company_id NULL) belong to the platform and cannot
   * be deleted by a company user. */
  /**
   * REQ-148: creating/editing/deleting company templates is the "Custom
   * per-company print templates" matrix row (Medium + Enterprise). Using
   * templates and restoring the seeded sample stay open on every plan.
   */
  private async assertCustomTemplatesAllowed(user: AuthedUser) {
    if (user.isPlatform) return;
    if (!(await planFlagEnabled(this.db, user.companyId, 'custom_print_templates'))) {
      throw new BadRequestException('Custom print templates are available on the Medium and Enterprise packages.');
    }
  }

  async deleteTemplate(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'reports.templates');
    await this.assertCustomTemplatesAllowed(user);
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a template');
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query(
        'SELECT company_id FROM print_templates WHERE id = $1 AND (company_id = $2 OR company_id IS NULL) AND deleted_at IS NULL',
        [id, user.companyId]);
      if (!existing.rows[0]) throw new NotFoundException('Template not found');
      if (existing.rows[0].company_id !== user.companyId) {
        throw new BadRequestException('The platform default cannot be deleted — it is shared by all companies');
      }
      await client.query('UPDATE print_templates SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now() WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  async restoreTemplate(user: AuthedUser, id: string) {
    requireRight(user, 'reports.templates');
    await this.assertCustomTemplatesAllowed(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query(
        'SELECT company_id FROM print_templates WHERE id = $1 AND (company_id = $2 OR company_id IS NULL) AND deleted_at IS NOT NULL',
        [id, user.companyId]);
      if (!existing.rows[0]) throw new NotFoundException('Deleted template not found');
      if (existing.rows[0].company_id !== user.companyId) {
        throw new BadRequestException('Only your own company templates can be restored');
      }
      await client.query('UPDATE print_templates SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now() WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'restore' });
      return { id, restored: true };
    });
  }

  async saveTemplate(user: AuthedUser, dto: any) {
    requireRight(user, 'reports.templates');
    await this.assertCustomTemplatesAllowed(user);
    return this.db.withTenant(user.companyId, async (client) => {
      if (dto.id) {
        const existing = await client.query(
          'SELECT company_id FROM print_templates WHERE id = $1 AND (company_id = $2 OR company_id IS NULL) AND deleted_at IS NULL',
          [dto.id, user.companyId]);
        if (!existing.rows[0]) throw new NotFoundException('Template not found');
        if (existing.rows[0].company_id !== user.companyId) {
          throw new BadRequestException('The platform default cannot be edited — save a company copy instead');
        }
        await client.query(
          `UPDATE print_templates SET name = $1, html_body = $2, css = $3, paper_size = $4, is_active = $5, branch_id = $7, updated_at = now() WHERE id = $6 AND company_id = $8`,
          [dto.name, dto.htmlBody, dto.css ?? '', dto.paperSize ?? 'A4', dto.isActive ?? true, dto.id,
           await this.checkedBranch(client, user, dto.branchId), user.companyId]);
        return { id: dto.id };
      }
      const res = await client.query(
        `INSERT INTO print_templates (company_id, branch_id, doc_type, name, html_body, css, paper_size, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [user.companyId, await this.checkedBranch(client, user, dto.branchId), dto.docType, dto.name, dto.htmlBody, dto.css ?? '', dto.paperSize ?? 'A4', user.employeeId]);
      await this.audit.log(client, { ...this.ctx(user), entityId: res.rows[0].id, action: 'create', newValue: `template for ${dto.docType}` });
      return { id: res.rows[0].id };
    });
  }

  /** A branch id supplied for a template must belong to the user's company. */
  private async checkedBranch(client: any, user: AuthedUser, branchId?: string | null): Promise<string | null> {
    if (!branchId) return null;
    // Single branch (owner, 16 Dec 2026): branch staff template only
    // their one branch; management may name any same-company branch.
    resolveAccountBranch(user, branchId);
    const b = await client.query('SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [branchId, user.companyId]);
    if (!b.rows[0]) throw new BadRequestException('Branch not found in your company');
    return branchId;
  }

  /** Resolution order (REQ-138): the document branch's own copy first, then
   *  the company-wide template, then the platform default. Paths without a
   *  branch context keep the old two-step order. */
  private async resolveTemplate(client: any, companyId: string, docType: string, branchId?: string | null) {
    if (branchId) {
      const branch = await client.query(
        `SELECT * FROM print_templates WHERE company_id = $1 AND branch_id = $2 AND doc_type = $3 AND is_active = true AND deleted_at IS NULL
          ORDER BY created_at DESC LIMIT 1`, [companyId, branchId, docType]);
      if (branch.rows[0]) return { ...branch.rows[0], _scope: 'branch' };
    }
    const own = await client.query(
      `SELECT * FROM print_templates WHERE company_id = $1 AND branch_id IS NULL AND doc_type = $2 AND is_active = true AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`, [companyId, docType]);
    if (own.rows[0]) return { ...own.rows[0], _scope: 'company' };
    const platform = await client.query(
      `SELECT * FROM print_templates WHERE company_id IS NULL AND doc_type = $1 AND is_active = true AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`, [docType]);
    if (!platform.rows[0]) throw new NotFoundException(`No print template for ${docType}`);
    return { ...platform.rows[0], _scope: 'platform' };
  }

  // ---------------- Voucher data ----------------

  /** Company logo as an embedded data URI for the print frame (and for
   *  templates via {{company_logo_data_uri}}). Tenant-scoped exactly like
   *  CompanyLogoService.download: only this company's live logo row
   *  counts. Any failure (no logo, missing file, oversize) reads as "no
   *  logo" — a receipt must never break or show a broken image. */
  private async logoDataUri(client: any, companyId: string): Promise<string | null> {
    if (!this.storage) return null;
    try {
      const res = await client.query(
        `SELECT a.storage_key, a.mime_type
           FROM companies c
           JOIN attachments a ON a.id = c.logo_attachment_id
          WHERE c.id = $1 AND a.company_id = c.id
            AND a.entity_table = 'companies' AND a.entity_id = c.id
            AND a.kind = 'logo' AND a.deleted_at IS NULL`,
        [companyId],
      );
      const meta = res.rows[0];
      if (!meta || !['image/png', 'image/jpeg', 'image/webp'].includes(meta.mime_type)) return null;
      const data = await this.storage.get(meta.storage_key);
      if (!data?.length || data.length > 2 * 1024 * 1024) return null;
      return `data:${meta.mime_type};base64,${data.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private async voucherData(client: any, companyId: string, docType: string, docId: string, user?: AuthedUser) {
    const company = await client.query(
      'SELECT name, code, tagline, receipt_footer, software_name, address, phone, email, website FROM companies WHERE id = $1',
      [companyId]);
    const co = company.rows[0] ?? {};
    // Professional frame fields (owner, 16 Dec 2026), available to the
    // injected header/footer AND to templates as placeholders.
    let generatedBy: string | null = null;
    let generatedByDesignation: string | null = null;
    if (user?.employeeId) {
      const me = await client.query(
        'SELECT full_name, designation FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [user.employeeId, companyId]);
      generatedBy = me.rows[0]?.full_name ?? null;
      generatedByDesignation = me.rows[0]?.designation ?? null;
    }
    const frameFields = {
      company_name: co.name, company_code: co.code, company_tagline: co.tagline,
      company_receipt_footer: co.receipt_footer, company_software_name: co.software_name,
      company_address: co.address ?? null, company_phone: co.phone ?? null,
      company_email: co.email ?? null, company_website: co.website ?? null,
      company_logo_data_uri: await this.logoDataUri(client, companyId),
      generated_by: generatedBy, generated_by_designation: generatedByDesignation,
      generated_at: formatGeneratedAt(new Date()),
    };
    if (docType === 'payslip') {
      const res = await client.query(
        `SELECT l.*, e.full_name AS employee_name, e.designation, d.month, d.company_doc_no, d.branch_serial_no,
                d.branch_id, b.name AS branch_name, b.code AS branch_code,
                b.address AS branch_address, b.phone AS branch_phone, b.email AS branch_email
           FROM payroll_lines l
           JOIN employees e ON e.id = l.employee_id AND e.company_id = $2
           JOIN payroll_documents d ON d.id = l.payroll_id AND d.company_id = $2
           JOIN branches b ON b.id = d.branch_id AND b.company_id = $2
          WHERE l.id = $1`, [docId, companyId]);
      if (!res.rows[0]) throw new NotFoundException('Payslip line not found');
      return { ...res.rows[0], ...frameFields, lines: [] };
    }
    if (docType === 'visit_summary') {
      const res = await client.query(
        `SELECT v.*, p.name AS party_name, p.mobile AS party_mobile, b.name AS branch_name,
                b.code AS branch_code, b.address AS branch_address,
                b.phone AS branch_phone, b.email AS branch_email
           FROM customer_visits v
           JOIN parties p ON p.id = v.party_id AND p.company_id = v.company_id
           JOIN branches b ON b.id = v.branch_id AND b.company_id = v.company_id
          WHERE v.id = $1 AND v.company_id = $2 AND v.deleted_at IS NULL`,
        [docId, companyId]);
      if (!res.rows[0]) throw new NotFoundException('Visit not found');
      const v = res.rows[0];
      const { entries, totals } = await loadVisitEntries(client, companyId, v);
      return {
        doc_no: v.visit_no, branch_serial: v.branch_serial_no,
        doc_date: v.visit_date, ...v, ...totals, ...frameFields, lines: entries, in_lines: [],
      };
    }
    const cfg = VOUCHER_TABLES[docType];
    if (!cfg) throw new BadRequestException(`Unknown voucher type: ${docType}`);
    const head = await client.query(
      `SELECT d.*,
              ${cfg.party === false ? 'NULL AS party_name, NULL AS party_mobile' : 'p.name AS party_name, p.mobile AS party_mobile'},
              b.name AS branch_name, b.code AS branch_code,
              b.address AS branch_address, b.phone AS branch_phone, b.email AS branch_email${cfg.branchViaJob ? ', j.branch_id AS branch_id' : cfg.branchCol ? `, d.${cfg.branchCol} AS branch_id` : ''}${cfg.extraSelect ? `, ${cfg.extraSelect}` : ''},
              ${cfg.karigar ? 'ke.full_name AS karigar_name, kp.name AS karigar_party_name' : 'NULL AS karigar_name, NULL AS karigar_party_name'}
         FROM ${cfg.head} d
         ${cfg.party === false ? '' : 'LEFT JOIN parties p ON p.id = d.party_id AND p.company_id = $2'}
         ${cfg.branchViaJob
           ? 'LEFT JOIN workshop_documents j ON j.id = d.job_id AND j.company_id = $2 LEFT JOIN branches b ON b.id = j.branch_id AND b.company_id = $2'
           : `LEFT JOIN branches b ON b.id = d.${cfg.branchCol ?? 'branch_id'} AND b.company_id = $2`}
         ${cfg.extraJoins ?? ''}
         ${cfg.karigar ? 'LEFT JOIN employees ke ON ke.id = d.karigar_employee_id AND ke.company_id = $2 LEFT JOIN parties kp ON kp.id = d.karigar_party_id AND kp.company_id = $2' : ''}
        WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [docId, companyId]);
    if (!head.rows[0]) throw new NotFoundException('Document not found');
    let lines: any[] = [];
    if (cfg.lines) {
      // Lines hang off the company-gated head above; the product name is
      // joined only from the caller's own catalogue.
      const productJoin = cfg.linesProduct === null
        ? 'NULL AS product_name'
        : 'pr.name AS product_name';
      const productFrom = cfg.linesProduct === null
        ? ''
        : cfg.linesProduct === 'stock_item'
          ? 'LEFT JOIN stock_items si ON si.id = l.stock_item_id AND si.company_id = $2 LEFT JOIN products pr ON pr.id = si.product_id AND pr.company_id = $2'
          : 'LEFT JOIN products pr ON pr.id = l.product_id AND pr.company_id = $2';
      const lineRes = await client.query(
        `SELECT l.*, ${productJoin} FROM ${cfg.lines} l
           ${productFrom}
          WHERE l.${cfg.linesFk} = $1 ORDER BY l.id`,
        cfg.linesProduct === null ? [docId] : [docId, companyId]);
      lines = lineRes.rows;
    }
    let inLines: any[] = [];
    if (cfg.inLines) {
      const r = await client.query(
        `SELECT l.*, pr.name AS product_name FROM ${cfg.inLines} l
           LEFT JOIN products pr ON pr.id = l.product_id AND pr.company_id = $2
          WHERE l.${cfg.linesFk} = $1 ORDER BY l.id`, [docId, companyId]);
      inLines = r.rows;
    }
    const h = head.rows[0];
    const data: any = {
      doc_no: h.company_doc_no, branch_serial: h.branch_serial_no,
      doc_date: h.doc_date ?? h.return_date,
      ...h, ...frameFields, lines, in_lines: inLines,
    };
    if (docType === 'gold_cast') {
      // REQ-138 print-data additions for the sample receipt design: line
      // totals and the gold-balance strip, computed from the document itself
      // (posted documents use their stored posted delta).
      const sum = (key: string, scale: number) => lines.reduce((acc: string, l: any) => dAdd(acc, String(l[key] ?? 0), scale), '0');
      data.total_cast_weight = dAdd(sum('cast_weight', 3), '0', 3);
      data.total_waste = dAdd(sum('waste', 4), '0', 4);
      data.total_weight = dAdd(sum('tot_weight', 4), '0', 4);
      data.total_net_weight = dAdd(sum('net_weight', 4), '0', 4);
      data.physical_gold_received = dSub(String(h.receive_gold ?? 0), String(h.converted_gold ?? 0), 3);
      const party = await client.query(
        'SELECT gold_balance FROM party_balances WHERE party_id = $1 AND company_id = $2', [h.party_id, companyId]);
      const current = String(party.rows[0]?.gold_balance ?? 0);
      const delta = String(h.posted_gold_delta ?? 0);
      data.prev_gold_balance = dSub(current, delta, 3);
      data.posted_gold_delta = dAdd(delta, '0', 3);
      data.updated_gold_balance = dAdd(data.prev_gold_balance, delta, 3);
    }
    return data;
  }

  /** View/print gate: same right (and package module) as the family's
   *  page view. Payslip rides payroll prepare. */
  private assertPrintRight(user: AuthedUser, docType: string) {
    if (docType === 'payslip') { requireRight(user, 'hr_payroll.prepare'); return; }
    // Visit Summary: visits.print is an operation right (no Owner portal page).
    if (docType === 'visit_summary') { requireRight(user, 'visits.print'); return; }
    const cfg = VOUCHER_TABLES[docType];
    if (!cfg) throw new BadRequestException(`Unknown voucher type: ${docType}`);
    if (docType === 'gold_cash') return; // direction checked on the loaded document
    requireRight(user, cfg.right);
  }

  /** Gold/Cash print: the document's own direction decides the grant. */
  private assertGoldCashPrintRight(user: AuthedUser, docType: string, record: any) {
    if (docType !== 'gold_cash') return;
    const kind = record?.kind;
    if (kind !== 'receive' && kind !== 'payment') throw new BadRequestException('Unknown Gold/Cash kind');
    requireRight(user, `gold_cash.${kind}.print`);
  }

  /** Print-data for the web print view: the saved record exactly as stored
   *  (figures never recomputed) plus the resolved template — branch copy
   *  first, company-wide fallback, platform default last. Resolution is
   *  read-only: a customised branch template is never overwritten here. */
  /** The standard professional header/footer for one render. */
  private frame(docType: string, record: any, paperSize: string) {
    const info = frameInfoFromRecord(docType, record, new Date());
    if (record?.generated_at) info.generatedAt = record.generated_at;
    return {
      headerHtml: buildPrintHeader(info, paperSize),
      footerHtml: buildPrintFooter(info, paperSize),
      css: printFrameCss(info, paperSize),
    };
  }

  /** Print popup paper override (?paper=thermal80|A5|A4): undefined keeps
   *  the resolved template's paper; anything else invalid is a 400 before
   *  any query. The override changes paper/frame/adaptation only — never
   *  template resolution (branch > company > platform) or print rights. */
  private paperOverride(paper?: string): PrintPaper | undefined {
    if (paper === undefined) return undefined;
    if (!isPrintPaper(paper)) {
      throw new BadRequestException(`Invalid paper: ${paper}. Use thermal80, A5 or A4`);
    }
    return paper;
  }

  async printData(user: AuthedUser, docType: string, docId: string, paper?: string) {
    const override = this.paperOverride(paper);
    this.assertPrintRight(user, docType);
    return this.db.withTenant(user.companyId, async (client) => {
      const record = await this.voucherData(client, user.companyId, docType, docId, user);
      this.assertGoldCashPrintRight(user, docType, record);
      const t = await this.resolveTemplate(client, user.companyId, docType,
        docType === 'payslip' ? null : (record as any).branch_id ?? null);
      const paperSize = override ?? t.paper_size;
      const body = renderTemplate(t.html_body, record);
      return {
        doc_type: docType,
        // Effective (chosen) paper; template.paper_size stays the design's.
        paper_size: paperSize,
        record,
        template: {
          id: t.id, name: t.name, doc_type: t.doc_type, paper_size: t.paper_size,
          html_body: t.html_body, css: t.css, scope: t._scope,
          company_id: t.company_id, branch_id: t.branch_id ?? null,
        },
        html: wrapDocument(body, t.css, paperSize, this.frame(docType, record, paperSize), t.paper_size),
      };
    });
  }

  /** Single template view (own or platform default). */
  async getTemplate(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT t.*, b.name AS branch_name FROM print_templates t
           LEFT JOIN branches b ON b.id = t.branch_id AND b.company_id = t.company_id
          WHERE t.id = $1 AND (t.company_id = $2 OR t.company_id IS NULL) AND t.deleted_at IS NULL`,
        [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Template not found');
      return res.rows[0];
    });
  }

  async renderVoucher(user: AuthedUser, docType: string, docId: string, paper?: string) {
    const override = this.paperOverride(paper);
    this.assertPrintRight(user, docType);
    return this.db.withTenant(user.companyId, async (client) => {
      const data = await this.voucherData(client, user.companyId, docType, docId, user);
      this.assertGoldCashPrintRight(user, docType, data);
      const template = await this.resolveTemplate(client, user.companyId, docType,
        docType === 'payslip' ? null : (data as any).branch_id ?? null);
      const paperSize = override ?? template.paper_size;
      const body = renderTemplate(template.html_body, data);
      return {
        html: wrapDocument(body, template.css, paperSize, this.frame(docType, data, paperSize), template.paper_size),
        templateId: template.id,
        // paperSize = effective (chosen) paper; templatePaperSize = design's.
        paperSize, templatePaperSize: template.paper_size,
      };
    });
  }

  async renderVoucherPdf(user: AuthedUser, docType: string, docId: string, paper?: string): Promise<Buffer> {
    // renderVoucher validates the paper first, so an invalid override is a
    // 400 even on a host without Chromium configured. The PDF honours the
    // chosen paper through @page (preferCSSPageSize below).
    const { html, paperSize } = await this.renderVoucher(user, docType, docId, paper);
    const chromiumPath = process.env.CHROMIUM_PATH;
    if (!chromiumPath) {
      throw new BadRequestException('PDF rendering is not configured on this host (CHROMIUM_PATH is not set) — the HTML voucher is available');
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const puppeteer = require('puppeteer-core');
    const browser = await puppeteer.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      // Thermal roll CSS is `80mm auto` (correct for a roll printer,
      // but Chromium PDF needs a finite height or it falls back to
      // Letter width) — give PDF an explicit 80mm-wide page.
      const pdf = await page.pdf(paperSize === 'thermal80'
        ? { printBackground: true, width: '80mm', height: '297mm', margin: { top: 0, bottom: 0, left: 0, right: 0 } }
        : { printBackground: true, preferCSSPageSize: true });
      return Buffer.from(pdf);
    } finally {
      await browser.close();
    }
  }
}
