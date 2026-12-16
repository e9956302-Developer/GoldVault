import { readFileSync } from 'fs';
import { join } from 'path';
import { SAMPLE_TEMPLATES, seedBranchSampleTemplates } from './sample-templates';

/**
 * REQ-138 acceptance: the migration's SQL copy of the Gold Cast sample must
 * be byte-identical to the service constant (single source of truth), and
 * the seeding function must be idempotent under the skip rule. The current
 * copy lives in 0060 (professional print frame replaced the sample's own
 * head/foot, 16 Dec 2026); 0035 holds the superseded original the 0060
 * upgrade matches on. Migration 0069 relabels the Gold Cast sample's
 * Purity column to Impurity (true impurity factor, owner 16 Dec 2026),
 * so the 0060 copy differs from the constant by that one label.
 */
describe('sample templates (REQ-138)', () => {
  const sql = readFileSync(join(__dirname, '../../../../db/migrations/0060_contact_fields.sql'), 'utf8');

  it('migration SQL copy is byte-identical to the service constant', () => {
    const html = sql.split('$gvhtml$')[1];
    const css = sql.split('$gvcss$')[1];
    expect(html.replace('<th class="r">Purity</th>', '<th class="r">Impurity</th>')).toBe(SAMPLE_TEMPLATES.gold_cast.htmlBody);
    expect(css).toBe(SAMPLE_TEMPLATES.gold_cast.css);
    expect(SAMPLE_TEMPLATES.gold_cast.name).toBe('Gold Cast Receipt — Sample');
    expect(SAMPLE_TEMPLATES.gold_cast.paperSize).toBe('A5');
  });

  it('sample has no signature block', () => {
    expect(SAMPLE_TEMPLATES.gold_cast.htmlBody.toLowerCase()).not.toContain('signature');
  });

  it('seeding skips a branch that already has a template and inserts otherwise', async () => {
    const calls: string[] = [];
    const mkClient = (existing: any[]) => ({
      query: async (q: string) => {
        calls.push(q);
        if (q.startsWith('SELECT id FROM print_templates')) return { rows: existing };
        return { rows: [] };
      },
    });
    await expect(seedBranchSampleTemplates(mkClient([{ id: 't1' }]) as any, 'c1', 'b1')).resolves.toBe(0);
    await expect(seedBranchSampleTemplates(mkClient([]) as any, 'c1', 'b1')).resolves.toBe(1);
  });
});
