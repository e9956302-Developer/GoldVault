import { BadRequestException } from '@nestjs/common';

/**
 * Deleted-reference guard (owner ruling, 16 Dec 2026): a document may
 * never post/save against a soft-deleted master record. Every posting
 * path validates its referenced party / branch / counter / product /
 * category / employee / tag BEFORE numbering or balance effects, all
 * deleted references are named together in one refusal, and the whole
 * save rolls back — nothing partially saved, no number consumed.
 *
 * Message shape: "Party <name> is deleted. Restore it or change party."
 */

export type ReferenceKind =
  | 'party' | 'branch' | 'counter' | 'product' | 'category'
  | 'employee' | 'tag' | 'expenseType';

export interface LiveReference {
  kind: ReferenceKind;
  id?: string | null;
}

const KIND_META: Record<ReferenceKind, { table: string; label: string; nameExpr: string; changeNoun: string }> = {
  party: { table: 'parties', label: 'Party', nameExpr: 'name', changeNoun: 'party' },
  branch: { table: 'branches', label: 'Branch', nameExpr: 'name', changeNoun: 'branch' },
  counter: { table: 'cash_counters', label: 'Counter', nameExpr: 'name', changeNoun: 'counter' },
  product: { table: 'products', label: 'Product', nameExpr: 'name', changeNoun: 'product' },
  category: { table: 'product_categories', label: 'Category', nameExpr: 'name', changeNoun: 'category' },
  employee: { table: 'employees', label: 'Employee', nameExpr: 'full_name', changeNoun: 'employee' },
  tag: { table: 'stock_items', label: 'Tag', nameExpr: 'tag_no', changeNoun: 'tag' },
  expenseType: { table: 'expense_types', label: 'Expense type', nameExpr: 'name', changeNoun: 'expense type' },
};

export const ref = (kind: ReferenceKind, id?: string | null): LiveReference => ({ kind, id });
export const refs = (kind: ReferenceKind, ids: (string | null | undefined)[] = []): LiveReference[] =>
  ids.map((id) => ({ kind, id }));

/**
 * Refuse when any referenced record is soft-deleted, naming every
 * deleted one together. Missing/foreign ids are left to the existing
 * ownership checks (they are indistinguishable from not-found there);
 * this guard only speaks for records that exist in the company and
 * are deleted. Counter sessions have no deleted_at of their own, so
 * callers pass the counter behind the session — see
 * assertCounterSessionLive.
 */
export async function assertReferencesLive(
  client: any,
  companyId: string,
  references: LiveReference[],
): Promise<void> {
  const byKind = new Map<ReferenceKind, string[]>();
  for (const r of references) {
    if (!r.id) continue;
    const ids = byKind.get(r.kind) ?? [];
    if (!ids.includes(r.id)) ids.push(r.id);
    byKind.set(r.kind, ids);
  }
  const problems: string[] = [];
  for (const [kind, ids] of byKind) {
    const meta = KIND_META[kind];
    const res = await client.query(
      `SELECT ${meta.nameExpr} AS name FROM ${meta.table}
        WHERE company_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NOT NULL
        ORDER BY ${meta.nameExpr}`,
      [companyId, ids],
    );
    for (const row of res.rows) {
      problems.push(`${meta.label} ${row.name} is deleted. Restore it or change ${meta.changeNoun}.`);
    }
  }
  if (problems.length) throw new BadRequestException(problems.join(' '));
}

/** The counter behind a session: a deleted counter blocks posting to
 *  its (still open) session, named like any other deleted reference. */
export async function assertCounterSessionLive(
  client: any,
  companyId: string,
  sessionId?: string | null,
): Promise<void> {
  if (!sessionId) return;
  const res = await client.query(
    `SELECT c.id FROM counter_sessions s
       JOIN cash_counters c ON c.id = s.counter_id AND c.company_id = s.company_id
      WHERE s.id = $1 AND s.company_id = $2`,
    [sessionId, companyId],
  );
  if (res.rows[0]) {
    await assertReferencesLive(client, companyId, [ref('counter', res.rows[0].id)]);
  }
}

const LINE_TABLES = new Set([
  'gold_cast_lines', 'gold_cast_jewellery_lines', 'jewellery_order_lines',
  'jewellery_receive_lines', 'opening_balance_lines', 'opening_stock_lines',
  'sales_lines', 'transfer_lines', 'melting_issue_lines', 'workshop_issue_lines',
  'workshop_return_lines', 'stock_conversion_lines', 'stock_conversion_in_lines',
  'payroll_lines',
]);

/** References carried by a document's lines (product per line, tag per
 *  sales line), so header + line deleted records are named together.
 *  Table/column are closed-set checked — never client input. */
export async function lineReferences(
  client: any,
  lineTable: string,
  documentId: string,
  kind: ReferenceKind = 'product',
  column = 'product_id',
  documentColumn = 'document_id',
): Promise<LiveReference[]> {
  if (!LINE_TABLES.has(lineTable) || !['product_id', 'stock_item_id', 'party_id', 'employee_id'].includes(column)
      || !['document_id', 'payroll_id', 'return_id'].includes(documentColumn)) {
    throw new Error(`lineReferences: unsupported ${lineTable}.${column}`);
  }
  const res = await client.query(
    `SELECT ${column} AS ref_id FROM ${lineTable} WHERE ${documentColumn} = $1`,
    [documentId],
  );
  return refs(kind, res.rows.map((r: any) => r.ref_id));
}
