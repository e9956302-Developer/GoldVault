import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';

export interface AuditContext {
  companyId: string | null;
  branchId?: string | null;
  employeeId?: string | null;
  sessionId?: string | null;
  deviceId?: string | null;
  ipAddress?: string | null;
}

export interface AuditEntry extends AuditContext {
  entityTable: string;
  entityId?: string | null;
  documentNo?: string | null;
  action: string; // create | edit | delete | restore | login | logout | approve | ...
  fieldName?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  reason?: string | null;
}

/**
 * Append-only audit log writer (spec section 11.2).
 * Always called with the SAME client/transaction as the change it records:
 * a change can never exist without its log entry, and a rolled-back change
 * logs nothing. The application DB role holds INSERT + SELECT only on
 * audit_log, so entries cannot be edited or deleted afterwards.
 */
@Injectable()
export class AuditService {
  async log(client: PoolClient, entry: AuditEntry): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (company_id, branch_id, employee_id, session_id, device_id, ip_address,
                              entity_table, entity_id, document_no, action, field_name, old_value, new_value, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        entry.companyId, entry.branchId ?? null, entry.employeeId ?? null, entry.sessionId ?? null,
        entry.deviceId ?? null, entry.ipAddress ?? null, entry.entityTable, entry.entityId ?? null,
        entry.documentNo ?? null, entry.action, entry.fieldName ?? null,
        entry.oldValue ?? null, entry.newValue ?? null, entry.reason ?? null,
      ],
    );
  }

  /** One audit entry per changed field (old -> new), spec section 11.2. */
  async logDiff(
    client: PoolClient,
    ctx: AuditContext & { entityTable: string; entityId?: string | null; documentNo?: string | null },
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    fields: string[],
  ): Promise<void> {
    for (const field of fields) {
      const oldV = before?.[field];
      const newV = after?.[field];
      if (String(oldV ?? '') !== String(newV ?? '')) {
        await this.log(client, {
          ...ctx,
          action: 'edit',
          fieldName: field,
          oldValue: oldV === null || oldV === undefined ? null : String(oldV),
          newValue: newV === null || newV === undefined ? null : String(newV),
        });
      }
    }
  }
}
