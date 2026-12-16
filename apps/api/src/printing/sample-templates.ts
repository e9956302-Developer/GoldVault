/**
 * Sample print templates (REQ-138, owner decision 5 Dec 2026): a registry of
 * ready-made sample designs keyed by doc_type. Every branch of every company
 * is seeded with the samples when the branch is created (and by the 0035
 * backfill for existing branches). A seeded copy is the branch's OWN record —
 * fully editable/deletable by the company — and seeding NEVER overwrites: a
 * branch that already has a non-deleted template for the doc_type is skipped.
 *
 * This module is the single source of truth for sample content. Migration
 * 0060 carries a SQL copy of the gold_cast entry (the professional print
 * frame replaced the sample's own head/foot, owner 16 Dec 2026; 0035
 * carries the superseded original; 0069 relabels its Purity column to
 * Impurity); a spec test asserts the 0060 copy and this constant match
 * apart from that label, so they cannot drift. The injected
 * frame (print-frame.ts) supplies company/branch/title header and the
 * GoldVault footer, so samples carry neither.
 */

export interface SampleTemplate {
  name: string;
  paperSize: string;
  htmlBody: string;
  css: string;
}

const GOLD_CAST_HTML = `<table class="meta">
  <tr><td><strong>Receipt No:</strong> {{doc_no}}</td><td class="r"><strong>Branch Serial:</strong> {{branch_serial}}</td></tr>
  <tr><td><strong>Party:</strong> {{party_name}} · {{party_mobile}}</td><td class="r"><strong>Date:</strong> {{doc_date}} · <strong>Rate:</strong> Rs {{gold_rate}} / g</td></tr>
</table>
<table class="lines">
  <thead><tr><th>Product</th><th class="r">Cast Wt (g)</th><th class="r">Waste (g)</th><th class="r">Total Wt (g)</th><th class="r">Impurity</th><th class="r">Net Wt (g)</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{product_name}}</td><td class="r">{{cast_weight}}</td><td class="r">{{waste}}</td><td class="r">{{tot_weight}}</td><td class="r">{{purity_factor}}</td><td class="r">{{net_weight}}</td></tr>{{/each}}
    <tr class="tot"><td>Total</td><td class="r">{{total_cast_weight}}</td><td class="r">{{total_waste}}</td><td class="r">{{total_weight}}</td><td></td><td class="r">{{total_net_weight}}</td></tr>
  </tbody>
</table>
<table class="recv">
  <tr>
    <td class="cell gold">
      <div class="cap">GOLD RECEIVED</div>
      <table class="meta">
        <tr><td>Physical gold</td><td class="r">{{physical_gold_received}} g</td></tr>
        {{#if converted_gold}}<tr><td>Converted from amount</td><td class="r">{{converted_gold}} g</td></tr>{{/if}}
        <tr class="bold"><td>Total gold credited</td><td class="r">{{receive_gold}} g</td></tr>
      </table>
    </td>
    <td class="cell">
      <div class="cap">AMOUNT RECEIVED</div>
      <table class="meta">
        <tr><td>Cash received</td><td class="r">Rs {{receive_amount}}</td></tr>
        {{#if converted_gold}}<tr><td>Converted to gold @ Rs {{gold_rate}}</td><td class="r">{{converted_gold}} g</td></tr>{{/if}}
        <tr><td class="dim">Amount balance unchanged by Gold Cast</td><td></td></tr>
      </table>
    </td>
  </tr>
</table>
<div class="balstrip">
  <span>Previous gold balance <strong>{{prev_gold_balance}} g</strong></span>
  <span>This receipt <strong>{{posted_gold_delta}} g</strong></span>
  <span>Updated gold balance <strong>{{updated_gold_balance}} g</strong></span>
</div>
{{#if narration}}<div class="narr"><strong>Narration:</strong> {{narration}}</div>{{/if}}`;

const GOLD_CAST_CSS = `.meta { width: 100%; font-size: 11.5px; margin-top: 5px; }
.meta td { border: none; padding: 1px 0; }
.r { text-align: right; }
.lines { margin-top: 6px; font-size: 11.5px; }
.lines th, .lines td { padding: 2px 4px; }
.lines th { background: #fef3c7; }
.lines .tot { font-weight: 700; background: #fafaf9; }
.recv { width: 100%; margin-top: 7px; border-collapse: collapse; }
.recv .cell { width: 50%; vertical-align: top; border: 1px solid #999; padding: 5px 8px; }
.recv .cell.gold { background: #fffbeb; }
.recv .cap { font-size: 10px; font-weight: 700; letter-spacing: .08em; color: #92400e; }
.recv .meta { margin-top: 2px; }
.bold { font-weight: 700; }
.dim { color: #57534e; }
.balstrip { display: flex; justify-content: space-between; border: 1px solid #999; background: #fafaf9; padding: 4px 8px; margin-top: 7px; font-size: 11.5px; }
.narr { font-size: 11.5px; margin-top: 6px; }`;

export const SAMPLE_TEMPLATES: Record<string, SampleTemplate> = {
  gold_cast: {
    name: 'Gold Cast Receipt — Sample',
    paperSize: 'A5',
    htmlBody: GOLD_CAST_HTML,
    css: GOLD_CAST_CSS,
  },
};

/**
 * Idempotent seeding for one (company, branch) pair, inside the caller's
 * transaction. For each registered sample doc_type, inserts the sample copy
 * unless the branch already has a non-deleted template for that doc_type
 * (branch-level). Seeded rows carry created_by NULL — the system marker the
 * templates list shows as "Sample — seeded by system". Returns how many
 * rows were inserted.
 */
export async function seedBranchSampleTemplates(
  client: { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> },
  companyId: string,
  branchId: string,
): Promise<number> {
  let inserted = 0;
  for (const [docType, sample] of Object.entries(SAMPLE_TEMPLATES)) {
    const existing = await client.query(
      `SELECT id FROM print_templates
        WHERE company_id = $1 AND branch_id = $2 AND doc_type = $3 AND deleted_at IS NULL`,
      [companyId, branchId, docType],
    );
    if (existing.rows.length > 0) continue;
    await client.query(
      `INSERT INTO print_templates (company_id, branch_id, doc_type, name, html_body, css, paper_size, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NULL)`,
      [companyId, branchId, docType, sample.name, sample.htmlBody, sample.css, sample.paperSize],
    );
    inserted += 1;
  }
  return inserted;
}
