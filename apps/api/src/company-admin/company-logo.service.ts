import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../attachments/storage.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

/** Company icon/logo (owner, 15 Dec 2026): shown beside the company name
 *  at the top of the side menu; empty placeholder when none is set.
 *  Stored as an attachments row (entity_table='companies', kind='logo')
 *  pointed at by companies.logo_attachment_id (migration 0024).
 *
 *  Contract for web:
 *  - GET    /api/company/logo  binary image (any signed-in user of the
 *           company; fetch via apiRaw('/company/logo') -> blob). 404
 *           'Company logo not set' when no logo -> show placeholder.
 *  - POST   /api/company/logo  multipart/form-data, field 'file'.
 *           Owner / company_admin.manage only. PNG/JPEG/WebP, max 2 MB.
 *           Replaces the current logo (old attachment soft-deleted).
 *           -> { ok, logo_attachment_id, logo_url, file_name, mime_type, size_bytes }
 *  - DELETE /api/company/logo  Owner / company_admin.manage only,
 *           optional JSON body { reason }. Idempotent.
 *           -> { ok, removed, logo_attachment_id: null, logo_url: null }
 *  - GET /api/company/profile  company.logo_attachment_id (uuid|null) and
 *           company.logo_url ('/company/logo'|null, apiRaw-relative).
 */
export const COMPANY_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const COMPANY_LOGO_URL = '/company/logo';

const LOGO_TYPES: Record<string, { ext: string; matches: (b: Buffer) => boolean }> = {
  'image/png': {
    ext: 'png',
    matches: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  'image/jpeg': {
    ext: 'jpg',
    matches: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  'image/webp': {
    ext: 'webp',
    matches: (b) => b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
};

@Injectable()
export class CompanyLogoService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId,
      sessionId: user.sessionId, deviceId: user.deviceId,
    };
  }

  /** Validate type by declared MIME *and* magic bytes (a renamed file
   *  must not pass), size by the actual buffer. SVG is deliberately not
   *  accepted: it can carry script and would be served inline. */
  private validate(file: any): { mimeType: string; fileName: string } {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException('No logo file received');
    }
    if (file.buffer.length > COMPANY_LOGO_MAX_BYTES) {
      throw new BadRequestException('Company logo exceeds the 2 MB size limit');
    }
    const mimeType = String(file.mimetype ?? '').split(';')[0].trim().toLowerCase();
    const type = LOGO_TYPES[mimeType];
    if (!type || !type.matches(file.buffer)) {
      throw new BadRequestException('Company logo must be a PNG, JPEG or WebP image');
    }
    const base = String(file.originalname ?? 'logo')
      .split(/[\\/]/).pop()!
      .replace(/[^\w.\- ]+/g, '_')
      .replace(/\.[^.]*$/, '')
      .trim() || 'logo';
    return { mimeType, fileName: `${base}.${type.ext}` };
  }

  async upload(user: AuthedUser, file: any) {
    requireRight(user, 'company_admin.manage');
    const { mimeType, fileName } = this.validate(file);
    const stored = await this.storage.put(user.companyId, fileName, file.buffer);
    try {
      return await this.db.withTenant(user.companyId, async (client) => {
        // Lock the company row so two simultaneous uploads serialise and
        // the replaced logo is soft-deleted exactly once.
        const cur = await client.query(
          'SELECT logo_attachment_id FROM companies WHERE id = $1 FOR UPDATE',
          [user.companyId],
        );
        if (!cur.rows[0]) throw new NotFoundException('Company not found');
        const oldId: string | null = cur.rows[0].logo_attachment_id ?? null;
        const ins = await client.query(
          `INSERT INTO attachments (company_id, entity_table, entity_id, kind, file_name, mime_type, size_bytes, storage_key, caption, uploaded_by)
           VALUES ($1,'companies',$1,'logo',$2,$3,$4,$5,NULL,$6) RETURNING id`,
          [user.companyId, fileName, mimeType, stored.sizeBytes, stored.storageKey, user.employeeId],
        );
        const newId: string = ins.rows[0].id;
        await client.query(
          'UPDATE companies SET logo_attachment_id = $2 WHERE id = $1',
          [user.companyId, newId],
        );
        if (oldId && oldId !== newId) {
          await client.query(
            `UPDATE attachments SET deleted_at = now(), deleted_by = $1, delete_reason = 'Replaced company logo'
              WHERE id = $2 AND company_id = $3 AND deleted_at IS NULL`,
            [user.employeeId, oldId, user.companyId],
          );
        }
        await this.audit.log(client, {
          ...this.ctx(user), entityTable: 'companies', entityId: user.companyId,
          action: 'edit', fieldName: 'logo_attachment_id', oldValue: oldId, newValue: newId,
        });
        await this.audit.log(client, {
          ...this.ctx(user), entityTable: 'attachments', entityId: newId,
          action: 'create', newValue: `${fileName} on companies (company logo)`,
        });
        return {
          ok: true, logo_attachment_id: newId, logo_url: COMPANY_LOGO_URL,
          file_name: fileName, mime_type: mimeType, size_bytes: stored.sizeBytes,
        };
      });
    } catch (err) {
      // Never leave an orphaned stored file behind a failed transaction.
      await this.storage.delete(stored.storageKey).catch(() => undefined);
      throw err;
    }
  }

  /** The caller's own company logo. Tenant isolation is explicit: the
   *  attachment must belong to the caller's company and be that
   *  company's live logo row — a foreign/corrupt pointer reads as unset. */
  async download(user: AuthedUser) {
    const meta = await this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT a.id, a.storage_key, a.file_name, a.mime_type
           FROM companies c
           JOIN attachments a ON a.id = c.logo_attachment_id
          WHERE c.id = $1 AND a.company_id = c.id
            AND a.entity_table = 'companies' AND a.entity_id = c.id
            AND a.kind = 'logo' AND a.deleted_at IS NULL`,
        [user.companyId],
      );
      return res.rows[0] ?? null;
    });
    if (!meta) throw new NotFoundException('Company logo not set');
    const data = await this.storage.get(meta.storage_key);
    return { data, fileName: meta.file_name, mimeType: meta.mime_type, attachmentId: meta.id };
  }

  async remove(user: AuthedUser, reason?: string) {
    requireRight(user, 'company_admin.manage');
    const deleteReason = (reason ?? '').trim() || 'Company logo removed';
    return this.db.withTenant(user.companyId, async (client) => {
      const cur = await client.query(
        'SELECT logo_attachment_id FROM companies WHERE id = $1 FOR UPDATE',
        [user.companyId],
      );
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const oldId: string | null = cur.rows[0].logo_attachment_id ?? null;
      if (!oldId) return { ok: true, removed: false, logo_attachment_id: null, logo_url: null };
      await client.query(
        'UPDATE companies SET logo_attachment_id = NULL WHERE id = $1',
        [user.companyId],
      );
      await client.query(
        `UPDATE attachments SET deleted_at = now(), deleted_by = $1, delete_reason = $2
          WHERE id = $3 AND company_id = $4 AND deleted_at IS NULL`,
        [user.employeeId, deleteReason, oldId, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), entityTable: 'companies', entityId: user.companyId,
        action: 'edit', fieldName: 'logo_attachment_id', oldValue: oldId, newValue: null,
        reason: deleteReason,
      });
      return { ok: true, removed: true, logo_attachment_id: null, logo_url: null };
    });
  }
}
