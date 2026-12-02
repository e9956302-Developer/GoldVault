import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from './storage.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // per-file size limit (spec 9.8)

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async upload(user: AuthedUser, dto: { entityTable: string; entityId: string; kind?: string; caption?: string }, file: any) {
    requireRight(user, 'attachments.upload');
    if (!file) throw new BadRequestException('No file received');
    if (file.size > MAX_FILE_BYTES) throw new BadRequestException('File exceeds the 10 MB per-file limit');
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
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT id, entity_table, entity_id, kind, file_name, mime_type, size_bytes, caption, uploaded_by, created_at
           FROM attachments WHERE entity_table = $1 AND entity_id = $2 AND deleted_at IS NULL
          ORDER BY created_at DESC`, [entityTable, entityId]);
      return res.rows;
    });
  }

  async download(user: AuthedUser, id: string) {
    const meta = await this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'SELECT storage_key, file_name, mime_type FROM attachments WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!res.rows[0]) throw new NotFoundException('Attachment not found');
      return res.rows[0];
    });
    const data = await this.storage.get(meta.storage_key);
    return { data, fileName: meta.file_name, mimeType: meta.mime_type };
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'attachments.upload');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `UPDATE attachments SET deleted_at = now(), deleted_by = $1, delete_reason = $2
          WHERE id = $3 AND deleted_at IS NULL RETURNING id`, [user.employeeId, reason, id]);
      if (!res.rows[0]) throw new NotFoundException('Attachment not found');
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'attachments', entityId: id, action: 'delete', newValue: reason,
      });
      return { id };
    });
  }
}
