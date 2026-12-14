import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';

/** Nil UUID marks the company-wide sequence row in doc_counters (a real value,
 *  so the primary key / atomic upsert behave — NULL would not). */
export const COMPANY_SEQUENCE_BRANCH = '00000000-0000-0000-0000-000000000000';

export function formatCompanyDocNo(prefix: string, year: number, n: number): string {
  return `${prefix}-${year}-${String(n).padStart(6, '0')}`;
}
export function formatBranchSerialNo(prefix: string, branchCode: string, year: number, n: number): string {
  return `${prefix}-${branchCode}-${year}-${String(n).padStart(6, '0')}`;
}

/**
 * Dual document numbering (spec section 8A, decision 13).
 * Allocation happens INSIDE the caller's transaction at successful save:
 * one atomic upsert per sequence. A rolled-back save consumes nothing, so
 * branch serials stay gapless; a committed save consumes exactly one number.
 */
@Injectable()
export class NumberingService {
  async allocate(
    client: PoolClient,
    args: { companyId: string; branchId: string; branchCode: string; docType: string; year: number },
  ): Promise<{ companyDocNo: string; branchSerialNo: string }> {
    // Tenant gate: the branch must belong to the allocating company, and the
    // serial uses the branch's stored code — a foreign branch id (or a
    // caller-supplied code for someone else's branch) is refused here, the
    // one path every document family shares.
    const branch = await client.query(
      'SELECT code FROM branches WHERE id = $1 AND company_id = $2',
      [args.branchId, args.companyId],
    );
    if (!branch.rows[0]) throw new Error('Branch does not belong to this company');
    const companyNo = await this.next(client, args.companyId, COMPANY_SEQUENCE_BRANCH, args.docType, args.year);
    const branchNo = await this.next(client, args.companyId, args.branchId, args.docType, args.year);
    return {
      companyDocNo: formatCompanyDocNo(args.docType, args.year, companyNo),
      branchSerialNo: formatBranchSerialNo(args.docType, branch.rows[0].code, args.year, branchNo),
    };
  }

  private async next(
    client: PoolClient,
    companyId: string,
    branchId: string,
    docType: string,
    year: number,
  ): Promise<number> {
    const res = await client.query(
      `INSERT INTO doc_counters (company_id, branch_id, doc_type, year, last_no)
       VALUES ($1,$2,$3,$4,1)
       ON CONFLICT (company_id, branch_id, doc_type, year)
       DO UPDATE SET last_no = doc_counters.last_no + 1
       RETURNING last_no`,
      [companyId, branchId, docType, year],
    );
    return Number(res.rows[0].last_no);
  }
}
