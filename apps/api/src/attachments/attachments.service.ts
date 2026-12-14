import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from './storage.service';
import { AuthedUser } from '../auth/auth.types';
import { isManagementOnlyAccount, requireRight } from '../auth/rights';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // per-file size limit (spec 9.8)

/**
 * Tenant isolation: RLS is ENABLEd, not FORCEd, and the API connects as
 * table owner, so only explicit company_id predicates isolate. Attachments
 * are polymorphic (entity_table + entity_id with no FK), so attaching or
 * listing also verifies that the target entity itself belongs to the
 * caller's company. The entity table name is never interpolated from user
 * input — it is resolved through this allowlist of tenant tables that
 * carry company_id (line tables resolve through their parent document).
 * Unknown entity tables are rejected.
 */
const ENTITY_TABLES: Record<string, string> = {
  parties: 'parties',
  products: 'products',
  product_categories: 'product_categories',
  stock_items: 'stock_items',
  employees: 'employees',
  branches: 'branches',
  cash_counters: 'cash_counters',
  counter_sessions: 'counter_sessions',
  devices: 'devices',
  gold_cast_documents: 'gold_cast_documents',
  gold_cast_jewellery_documents: 'gold_cast_jewellery_documents',
  gold_cash_documents: 'gold_cash_documents',
  jewellery_order_documents: 'jewellery_order_documents',
  jewellery_receive_documents: 'jewellery_receive_documents',
  old_gold_purchase_documents: 'old_gold_purchase_documents',
  sales_documents: 'sales_documents',
  repair_documents: 'repair_documents',
  // The web repairs page stores attachments under this legacy label.
  repair_jobs: 'repair_documents',
  workshop_documents: 'workshop_documents',
  workshop_returns: 'workshop_returns',
  melting_documents: 'melting_documents',
  melting_receipts: 'melting_receipts',
  expense_documents: 'expense_documents',
  expense_types: 'expense_types',
  conversion_documents: 'conversion_documents',
  stock_conversion_documents: 'stock_conversion_documents',
  transfer_documents: 'transfer_documents',
  counter_transfer_documents: 'counter_transfer_documents',
  opening_balance_documents: 'opening_balance_documents',
  opening_stock_documents: 'opening_stock_documents',
  advance_documents: 'advance_documents',
  bonus_entries: 'bonus_entries',
  payroll_documents: 'payroll_documents',
  subscription_invoices: 'subscription_invoices',
  subscription_payments: 'subscription_payments',
};

/** Line tables have no company_id of their own; ownership comes from the parent. */
const ENTITY_LINE_TABLES: Record<string, { table: string; parent: string }> = {
  old_gold_purchase_lines: { table: 'old_gold_purchase_lines', parent: 'old_gold_purchase_documents' },
  sales_lines: { table: 'sales_lines', parent: 'sales_documents' },
  jewellery_order_lines: { table: 'jewellery_order_lines', parent: 'jewellery_order_documents' },
  jewellery_receive_lines: { table: 'jewellery_receive_lines', parent: 'jewellery_receive_documents' },
  gold_cast_lines: { table: 'gold_cast_lines', parent: 'gold_cast_documents' },
  gold_cast_jewellery_lines: { table: 'gold_cast_jewellery_lines', parent: 'gold_cast_jewellery_documents' },
  opening_balance_lines: { table: 'opening_balance_lines', parent: 'opening_balance_documents' },
  opening_stock_lines: { table: 'opening_stock_lines', parent: 'opening_stock_documents' },
  transfer_lines: { table: 'transfer_lines', parent: 'transfer_documents' },
};

/**
 * The one cross-company surface: a SaaS Admin (platform role) reviews
 * subscription payment proofs uploaded by tenant companies, so platform
 * users may reach attachments on subscription payments/invoices only.
 * Tenant users are always confined to their own company.
 */
const PLATFORM_ENTITY_TABLES = new Set(['subscription_payments', 'subscription_invoices']);

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private platformMayReach(user: AuthedUser, entityTable: string): boolean {
    return user.isPlatform && PLATFORM_ENTITY_TABLES.has(entityTable);
  }

  /** Company Admin = management only: an Owner reaches attachments on
   *  subscription payments/invoices (payment proofs) only; every other
   *  entity's attachments are employee operations. Returns true when the
   *  Owner-management path applies (no attachments.upload right needed). */
  private ownerManagementEntity(user: AuthedUser, entityTable: string): boolean {
    if (!isManagementOnlyAccount(user)) return false;
    if (!PLATFORM_ENTITY_TABLES.has(entityTable)) {
      throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    }
    return true;
  }

  /** Verify the attachment target exists inside the caller's company
   *  (or, for platform users, is a subscription payment/invoice). */
  private async assertEntityOwned(
    client: any, user: AuthedUser, entityTable: string, entityId: string,
  ): Promise<void> {
    const platform = this.platformMayReach(user, entityTable);
    const line = ENTITY_LINE_TABLES[entityTable];
    if (line) {
      const res = await client.query(
        `SELECT l.id FROM ${line.table} l
           JOIN ${line.parent} d ON d.id = l.document_id
          WHERE l.id = $1 AND ($3::boolean OR d.company_id = $2)`,
        [entityId, user.companyId, platform]);
      if (!res.rows[0]) throw new NotFoundException('Attachment target not found');
      return;
    }
    const table = ENTITY_TABLES[entityTable];
    if (!table) throw new BadRequestException(`Unsupported attachment target: ${entityTable}`);
    const res = await client.query(
      `SELECT id FROM ${table} WHERE id = $1 AND ($3::boolean OR company_id = $2)`,
      [entityId, user.companyId, platform]);
    if (!res.rows[0]) throw new NotFoundException('Attachment target not found');
  }

  async upload(user: AuthedUser, dto: { entityTable: string; entityId: string; kind?: string; caption?: string }, file: any) {
    if (!this.ownerManagementEntity(user, dto.entityTable)) requireRight(user, 'attachments.upload');
    if (!file) throw new BadRequestException('No file received');
    if (file.size > MAX_FILE_BYTES) throw new BadRequestException('File exceeds the 10 MB per-file limit');
    // Verify ownership BEFORE storing anything, so a foreign entity id
    // never even produces an orphaned file.
    await this.db.withTenant(user.companyId, async (client) => {
      await this.assertEntityOwned(client, user, dto.entityTable, dto.entityId);
    });
    const stored = await this.storage.put(user.companyId, file.originalname, file.buffer);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `INSERT INTO attachments (company_id, entity_table, entity_id, kind, file_name, mime_type, size_bytes, storage_key, caption, uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [user.companyId, dto.entityTable, dto.entityId, dto.kind ?? 'photo', file.originalname,
         file.mimetype, stored.sizeBytes, stored.storageKey, dto.caption ?? null, user.employeeId]);
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'attachments', entityId: res.rows[0].id, action: 'create',
        newValue: `${file.originalname} on ${dto.entityTable}`,
      });
      return { id: res.rows[0].id, fileName: file.originalname, sizeBytes: stored.sizeBytes };
    });
  }

  async list(user: AuthedUser, entityTable: string, entityId: string) {
    this.ownerManagementEntity(user, entityTable);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertEntityOwned(client, user, entityTable, entityId);
      // Platform proof review: the attachment rows carry the uploading
      // tenant's company_id, so the company predicate is relaxed only for
      // platform users on subscription entities (verified above).
      const res = await client.query(
        `SELECT id, entity_table, entity_id, kind, file_name, mime_type, size_bytes, caption, uploaded_by, created_at
           FROM attachments
          WHERE entity_table = $1 AND entity_id = $2 AND deleted_at IS NULL
            AND ($4::boolean OR company_id = $3)
          ORDER BY created_at DESC`,
        [entityTable, entityId, user.companyId, this.platformMayReach(user, entityTable)]);
      return res.rows;
    });
  }

  async download(user: AuthedUser, id: string) {
    const meta = await this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT storage_key, file_name, mime_type, entity_table FROM attachments
          WHERE id = $1 AND deleted_at IS NULL
            AND (company_id = $2
                 OR ($3::boolean AND entity_table IN ('subscription_payments', 'subscription_invoices')))`,
        [id, user.companyId, !!user.isPlatform]);
      if (!res.rows[0]) throw new NotFoundException('Attachment not found');
      return res.rows[0];
    });
    this.ownerManagementEntity(user, meta.entity_table);
    const data = await this.storage.get(meta.storage_key);
    return { data, fileName: meta.file_name, mimeType: meta.mime_type };
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    const owner = isManagementOnlyAccount(user);
    if (!owner) requireRight(user, 'attachments.upload');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `UPDATE attachments SET deleted_at = now(), deleted_by = $1, delete_reason = $2
          WHERE id = $3 AND deleted_at IS NULL
            AND (company_id = $4
                 OR ($5::boolean AND entity_table IN ('subscription_payments', 'subscription_invoices')))
            AND ($6::boolean = false OR entity_table IN ('subscription_payments', 'subscription_invoices'))
          RETURNING id`,
        [user.employeeId, reason, id, user.companyId, !!user.isPlatform, owner]);
      if (!res.rows[0]) throw new NotFoundException('Attachment not found');
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'attachments', entityId: id, action: 'delete', newValue: reason,
      });
      return { id };
    });
  }

  async restore(user: AuthedUser, id: string) {
    const owner = isManagementOnlyAccount(user);
    if (!owner) requireRight(user, 'attachments.upload');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `UPDATE attachments SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
          WHERE id = $1 AND deleted_at IS NOT NULL
            AND (company_id = $2
                 OR ($3::boolean AND entity_table IN ('subscription_payments', 'subscription_invoices')))
            AND ($4::boolean = false OR entity_table IN ('subscription_payments', 'subscription_invoices'))
          RETURNING id`,
        [id, user.companyId, !!user.isPlatform, owner]);
      if (!res.rows[0]) throw new NotFoundException('Deleted attachment not found');
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'attachments', entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
