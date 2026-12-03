import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { renderTemplate, wrapDocument } from './template.util';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

/**
 * Printing (spec section 10): per-company HTML/CSS templates over fixed
 * voucher data. Resolution order: the company's own active template for the
 * document type, else the platform default (company_id NULL). PDF rendering
 * uses headless Chromium (puppeteer-core) when CHROMIUM_PATH is configured
 * on the host; HTML is always available.
 */
const VOUCHER_TABLES: Record<string, { head: string; lines?: string; linesFk?: string }> = {
  gold_cast: { head: 'gold_cast_documents', lines: 'gold_cast_lines', linesFk: 'document_id' },
  gold_cast_jewellery: { head: 'gold_cast_jewellery_documents', lines: 'gold_cast_jewellery_lines', linesFk: 'document_id' },
  jewellery_order: { head: 'jewellery_order_documents', lines: 'jewellery_order_lines', linesFk: 'document_id' },
  jewellery_receive: { head: 'jewellery_receive_documents', lines: 'jewellery_receive_lines', linesFk: 'document_id' },
  gold_cash: { head: 'gold_cash_documents' },
  old_gold_purchase: { head: 'old_gold_purchase_documents', lines: 'old_gold_purchase_lines', linesFk: 'document_id' },
  ready_made_sale: { head: 'sales_documents', lines: 'sales_lines', linesFk: 'document_id' },
  repair_job: { head: 'repair_documents' },
  workshop_job: { head: 'workshop_documents', lines: 'workshop_issue_lines', linesFk: 'document_id' },
  workshop_return: { head: 'workshop_returns', lines: 'workshop_return_lines', linesFk: 'return_id' },
  melting: { head: 'melting_documents', lines: 'melting_issue_lines', linesFk: 'document_id' },
};

@Injectable()
export class PrintingService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'print_templates',
    };
  }

  // ---------------- Templates ----------------
  async listTemplates(user: AuthedUser, docType?: string, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT * FROM print_templates
          WHERE ($2::boolean AND deleted_at IS NOT NULL OR NOT $2::boolean AND deleted_at IS NULL)
           AND ($1::text IS NULL OR doc_type = $1) ORDER BY doc_type, company_id NULLS LAST, created_at DESC`,
        [docType ?? null, deleted]);
      return res.rows;
    });
  }

  /** Soft-delete a company template (DC.4 leftover, added with TX.8).
   * Platform defaults (company_id NULL) belong to the platform and cannot
   * be deleted by a company user. */
  async deleteTemplate(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'reports.templates');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a template');
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query('SELECT company_id FROM print_templates WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!existing.rows[0]) throw new NotFoundException('Template not found');
      if (existing.rows[0].company_id !== user.companyId) {
        throw new BadRequestException('The platform default cannot be deleted — it is shared by all companies');
      }
      await client.query('UPDATE print_templates SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now() WHERE id = $1',
        [id, user.employeeId, reason]);
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  async restoreTemplate(user: AuthedUser, id: string) {
    requireRight(user, 'reports.templates');
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query('SELECT company_id FROM print_templates WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
      if (!existing.rows[0]) throw new NotFoundException('Deleted template not found');
      if (existing.rows[0].company_id !== user.companyId) {
        throw new BadRequestException('Only your own company templates can be restored');
      }
      await client.query('UPDATE print_templates SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now() WHERE id = $1', [id]);
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'restore' });
      return { id, restored: true };
    });
  }

  async saveTemplate(user: AuthedUser, dto: any) {
    requireRight(user, 'reports.templates');
    return this.db.withTenant(user.companyId, async (client) => {
      if (dto.id) {
        const existing = await client.query('SELECT company_id FROM print_templates WHERE id = $1 AND deleted_at IS NULL', [dto.id]);
        if (!existing.rows[0]) throw new NotFoundException('Template not found');
        if (existing.rows[0].company_id !== user.companyId) {
          throw new BadRequestException('The platform default cannot be edited — save a company copy instead');
        }
        await client.query(
          `UPDATE print_templates SET name = $1, html_body = $2, css = $3, paper_size = $4, is_active = $5, updated_at = now() WHERE id = $6`,
          [dto.name, dto.htmlBody, dto.css ?? '', dto.paperSize ?? 'A4', dto.isActive ?? true, dto.id]);
        return { id: dto.id };
      }
      const res = await client.query(
        `INSERT INTO print_templates (company_id, doc_type, name, html_body, css, paper_size, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [user.companyId, dto.docType, dto.name, dto.htmlBody, dto.css ?? '', dto.paperSize ?? 'A4', user.employeeId]);
      await this.audit.log(client, { ...this.ctx(user), entityId: res.rows[0].id, action: 'create', newValue: `template for ${dto.docType}` });
      return { id: res.rows[0].id };
    });
  }

  private async resolveTemplate(client: any, companyId: string, docType: string) {
    const own = await client.query(
      `SELECT * FROM print_templates WHERE company_id = $1 AND doc_type = $2 AND is_active = true AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`, [companyId, docType]);
    if (own.rows[0]) return own.rows[0];
    const platform = await client.query(
      `SELECT * FROM print_templates WHERE company_id IS NULL AND doc_type = $1 AND is_active = true AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`, [docType]);
    if (!platform.rows[0]) throw new NotFoundException(`No print template for ${docType}`);
    return platform.rows[0];
  }

  // ---------------- Voucher data ----------------
  private async voucherData(client: any, companyId: string, docType: string, docId: string) {
    const company = await client.query('SELECT name FROM companies WHERE id = $1', [companyId]);
    if (docType === 'payslip') {
      const res = await client.query(
        `SELECT l.*, e.full_name AS employee_name, e.designation, d.month, d.company_doc_no, d.branch_serial_no,
                b.name AS branch_name
           FROM payroll_lines l
           JOIN employees e ON e.id = l.employee_id
           JOIN payroll_documents d ON d.id = l.payroll_id
           JOIN branches b ON b.id = d.branch_id
          WHERE l.id = $1`, [docId]);
      if (!res.rows[0]) throw new NotFoundException('Payslip line not found');
      return { company_name: company.rows[0].name, ...res.rows[0], lines: [] };
    }
    const cfg = VOUCHER_TABLES[docType];
    if (!cfg) throw new BadRequestException(`Unknown voucher type: ${docType}`);
    const head = await client.query(
      `SELECT d.*, p.name AS party_name, p.mobile AS party_mobile, b.name AS branch_name,
              ke.full_name AS karigar_name, kp.name AS karigar_party_name
         FROM ${cfg.head} d
         LEFT JOIN parties p ON p.id = d.party_id
         LEFT JOIN branches b ON b.id = d.branch_id
         LEFT JOIN employees ke ON ke.id = d.karigar_employee_id
         LEFT JOIN parties kp ON kp.id = d.karigar_party_id
        WHERE d.id = $1 AND d.deleted_at IS NULL`, [docId]);
    if (!head.rows[0]) throw new NotFoundException('Document not found');
    let lines: any[] = [];
    if (cfg.lines) {
      const fkValue = docId;
      const lineRes = await client.query(
        `SELECT l.*, pr.name AS product_name FROM ${cfg.lines} l
           LEFT JOIN products pr ON pr.id = l.product_id
          WHERE l.${cfg.linesFk} = $1 ORDER BY l.id`, [fkValue]);
      lines = lineRes.rows;
    }
    const h = head.rows[0];
    return {
      company_name: company.rows[0].name,
      doc_no: h.company_doc_no, branch_serial: h.branch_serial_no,
      doc_date: h.doc_date ?? h.return_date,
      ...h, lines,
    };
  }

  async renderVoucher(user: AuthedUser, docType: string, docId: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const template = await this.resolveTemplate(client, user.companyId, docType);
      const data = await this.voucherData(client, user.companyId, docType, docId);
      const body = renderTemplate(template.html_body, data);
      return { html: wrapDocument(body, template.css, template.paper_size), templateId: template.id, paperSize: template.paper_size };
    });
  }

  async renderVoucherPdf(user: AuthedUser, docType: string, docId: string): Promise<Buffer> {
    const { html } = await this.renderVoucher(user, docType, docId);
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
      const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
      return Buffer.from(pdf);
    } finally {
      await browser.close();
    }
  }
}
