import { BadRequestException } from '@nestjs/common';

/**
 * Auto product SKU (owner, 16 Dec 2026): simple 1, 2, 3 per home
 * (creating) branch, unique within that branch, never reused.
 * Allocation is one atomic doc_counters upsert (doc_type 'SKU',
 * year 0) inside the caller's transaction, so concurrent creates
 * cannot duplicate and a rolled-back save consumes no number.
 * The GREATEST guards keep the sequence ahead of any SKU that
 * exists without a counter row (e.g. restored/imported data).
 */
export async function allocateProductSku(
  client: any,
  companyId: string,
  preferredBranchId: string | null | undefined,
): Promise<{ homeBranchId: string; skuNo: number; sku: string }> {
  // Home branch: creator's own branch when it is a live branch of
  // this company, else the company's main (earliest live) branch.
  const branch = await client.query(
    `SELECT id FROM branches
      WHERE company_id = $1 AND deleted_at IS NULL
      ORDER BY (id = $2::uuid) DESC, created_at, id
      LIMIT 1`,
    [companyId, preferredBranchId ?? null],
  );
  const homeBranchId: string | undefined = branch.rows[0]?.id;
  if (!homeBranchId) {
    throw new BadRequestException('Create a branch before adding products');
  }
  const res = await client.query(
    `INSERT INTO doc_counters (company_id, branch_id, doc_type, year, last_no)
     SELECT $1, $2, 'SKU', 0,
            COALESCE((SELECT MAX(sku_no) FROM products
                       WHERE company_id = $1 AND home_branch_id = $2), 0) + 1
     ON CONFLICT (company_id, branch_id, doc_type, year)
     DO UPDATE SET last_no = GREATEST(doc_counters.last_no + 1, EXCLUDED.last_no)
     RETURNING last_no`,
    [companyId, homeBranchId],
  );
  const skuNo = Number(res.rows[0].last_no);
  return { homeBranchId, skuNo, sku: String(skuNo) };
}
