import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import {
  BackupCheckStatus, BackupKind, evaluateBackupStatus, LatestBackupCheck,
} from './platform-math';

/**
 * Backup Status (SaaS Admin options item 8, Phase C). Honest by
 * construction: the repo has NO backup/WAL/PITR code and NO backup
 * environment variables (checked 20 Dec 2026 — the only env names the
 * API reads are DATABASE_URL, JWT_SECRET, PORT, CORS_ORIGINS,
 * CHROMIUM_PATH, ATTACHMENTS_DIR and the BOOTSTRAP_ADMIN_* trio; the
 * spec §15 nightly + WAL regime is a hosting obligation, REQ-107).
 * So this service never probes or invents a backup: it reports the
 * latest MANUAL check records a SaaS Admin entered in
 * admin_backup_checks (migration 0076), and an unknown/alert state
 * when there are none. Alert thresholds live in platform-math.ts.
 */

const KINDS: BackupKind[] = ['backup', 'wal', 'restore_test'];
const STATUSES: BackupCheckStatus[] = ['ok', 'failed', 'unknown'];

export interface RecordCheckDto {
  kind?: string;
  status?: string;
  checkedAt?: string;
  sizeBytes?: number | null;
  note?: string | null;
}

@Injectable()
export class BackupStatusService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  async status(user: AuthedUser) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT DISTINCT ON (bc.kind)
              bc.kind, bc.status, bc.checked_at, bc.size_bytes, bc.note,
              e.full_name AS recorded_by_name
         FROM admin_backup_checks bc
         LEFT JOIN employees e ON e.id = bc.recorded_by
        WHERE bc.deleted_at IS NULL
        ORDER BY bc.kind, bc.checked_at DESC, bc.created_at DESC`,
    );
    const latest: Partial<Record<BackupKind, LatestBackupCheck | null>> = {};
    for (const row of rows) {
      latest[row.kind as BackupKind] = {
        kind: row.kind,
        status: row.status,
        checkedAt: new Date(row.checked_at).toISOString(),
        sizeBytes: row.size_bytes === null || row.size_bytes === undefined ? null : Number(row.size_bytes),
        note: row.note ?? null,
        recordedByName: row.recorded_by_name ?? null,
      };
    }
    const evaluated = evaluateBackupStatus(latest, new Date());
    return {
      ...evaluated,
      integration: {
        configured: false,
        detail:
          'No backup integration is configured in the API. Status comes only from manual check records recorded below; nothing here is probed automatically.',
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async listChecks(user: AuthedUser, includeDeleted = false) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT bc.id, bc.kind, bc.status, bc.checked_at, bc.size_bytes, bc.note,
              bc.created_at, bc.deleted_at, bc.delete_reason,
              e.full_name AS recorded_by_name
         FROM admin_backup_checks bc
         LEFT JOIN employees e ON e.id = bc.recorded_by
        WHERE ($1::boolean OR bc.deleted_at IS NULL)
        ORDER BY bc.checked_at DESC, bc.created_at DESC
        LIMIT 10000`,
      [includeDeleted],
    );
  }

  async recordCheck(user: AuthedUser, dto: RecordCheckDto) {
    this.requirePlatform(user);
    const errors: string[] = [];
    const kind = (dto.kind ?? '').trim() as BackupKind;
    if (!KINDS.includes(kind)) errors.push(`kind: choose one of ${KINDS.join(', ')}`);
    const status = (dto.status ?? '').trim() as BackupCheckStatus;
    if (!STATUSES.includes(status)) errors.push(`status: choose one of ${STATUSES.join(', ')}`);
    const checkedAt = dto.checkedAt ? new Date(dto.checkedAt) : new Date();
    if (Number.isNaN(checkedAt.getTime())) errors.push('checkedAt: enter a valid date and time');
    else if (checkedAt.getTime() > Date.now() + 5 * 60_000) {
      errors.push('checkedAt: a check cannot be recorded in the future');
    }
    let sizeBytes: number | null = null;
    if (dto.sizeBytes !== undefined && dto.sizeBytes !== null && dto.sizeBytes !== ('' as any)) {
      sizeBytes = Number(dto.sizeBytes);
      if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
        errors.push('sizeBytes: must be a whole number of bytes, 0 or more');
      }
    }
    const note = (dto.note ?? '').trim() || null;
    if (note && note.length > 500) errors.push('note: keep it under 500 characters');
    if (errors.length) throw new BadRequestException(errors.join('; '));

    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO admin_backup_checks (checked_at, kind, status, size_bytes, note, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, kind, status, checked_at, size_bytes, note`,
        [checkedAt.toISOString(), kind, status, sizeBytes, note, user.employeeId],
      );
      const row = res.rows[0];
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_backup_checks', entityId: row.id,
        action: 'create', newValue: `${kind} ${status} at ${checkedAt.toISOString()}`,
      });
      return row;
    });
  }

  async removeCheck(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) {
      throw new BadRequestException('reason: give a reason (min 3 characters)');
    }
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_backup_checks
            SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Backup check record not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_backup_checks', entityId: id,
        action: 'delete', reason: reason.trim(),
      });
      return { id, deleted: true };
    });
  }

  async restoreCheck(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_backup_checks
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted backup check record not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_backup_checks', entityId: id,
        action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
