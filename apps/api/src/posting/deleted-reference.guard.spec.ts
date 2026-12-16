import {
  assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs,
} from './deleted-reference.guard';
import { PostingService } from './posting.service';

/**
 * Deleted-reference guard (owner ruling, 16 Dec 2026): posting/save
 * against a soft-deleted party/branch/counter/product/category/
 * employee/tag is refused, every deleted record named together.
 */
describe('deleted-reference guard', () => {
  const deleted: Record<string, { id: string; name: string }[]> = {
    parties: [{ id: 'p1', name: 'Ahmed Jewellers' }],
    branches: [{ id: 'b1', name: 'Main Branch' }],
    products: [{ id: 'pr1', name: 'Ring 22K' }, { id: 'pr2', name: 'Bangle 21K' }],
    product_categories: [{ id: 'c1', name: 'Ring' }],
    employees: [{ id: 'e1', name: 'Waqar' }],
    cash_counters: [{ id: 'ct1', name: 'Counter 1' }],
    stock_items: [{ id: 't1', name: 'TAG-9' }],
  };
  const client = {
    query: jest.fn(async (sql: string, params: any[]) => {
      const flat = sql.replace(/\s+/g, ' ');
      if (flat.startsWith('SELECT c.id FROM counter_sessions')) {
        return { rows: params[0] === 'sess-deleted-counter' ? [{ id: 'ct1' }] : [{ id: 'ct-live' }] };
      }
      const m = flat.match(/AS name FROM (\w+) WHERE company_id = \$1 AND id = ANY/);
      if (m) {
        const rows = (deleted[m[1]] ?? []).filter((r) => params[1].includes(r.id))
          .map((r) => ({ name: r.name })).sort((a, b) => a.name.localeCompare(b.name));
        return { rows };
      }
      if (flat.includes('AS ref_id FROM')) {
        return { rows: [{ ref_id: 'pr1' }, { ref_id: 'pr-live' }] };
      }
      if (flat.startsWith('SELECT 1 FROM parties')) return { rows: [{ '?column?': 1 }] };
      return { rows: [] };
    }),
  };

  it('names every deleted reference together in one refusal', async () => {
    await expect(assertReferencesLive(client, 'co1', [
      ref('branch', 'b1'), ref('party', 'p1'),
      ...refs('product', ['pr1', 'pr2', 'pr-live']),
      ref('category', 'c1'), ref('employee', 'e1'), ref('tag', 't1'),
    ])).rejects.toThrow(
      'Branch Main Branch is deleted. Restore it or change branch. '
      + 'Party Ahmed Jewellers is deleted. Restore it or change party. '
      + 'Product Bangle 21K is deleted. Restore it or change product. '
      + 'Product Ring 22K is deleted. Restore it or change product. '
      + 'Category Ring is deleted. Restore it or change category. '
      + 'Employee Waqar is deleted. Restore it or change employee. '
      + 'Tag TAG-9 is deleted. Restore it or change tag.',
    );
  });

  it('passes live references, dedupes and ignores null ids', async () => {
    await expect(assertReferencesLive(client, 'co1', [
      ref('party', 'p-live'), ref('party', 'p-live'), ref('branch', null), ref('product', undefined),
    ])).resolves.toBeUndefined();
  });

  it('scopes the check to the company', async () => {
    client.query.mockClear();
    await assertReferencesLive(client, 'co-9', [ref('party', 'p-live')]);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('company_id = $1'), ['co-9', ['p-live']],
    );
  });

  it('a deleted counter behind an open session blocks posting', async () => {
    await expect(assertCounterSessionLive(client, 'co1', 'sess-deleted-counter'))
      .rejects.toThrow('Counter Counter 1 is deleted. Restore it or change counter.');
    await expect(assertCounterSessionLive(client, 'co1', 'sess-live')).resolves.toBeUndefined();
    await expect(assertCounterSessionLive(client, 'co1', null)).resolves.toBeUndefined();
  });

  it('lineReferences collects line product ids for the together check', async () => {
    const lineRefs = await lineReferences(client, 'gold_cast_lines', 'doc1');
    expect(lineRefs).toEqual([{ kind: 'product', id: 'pr1' }, { kind: 'product', id: 'pr-live' }]);
    await expect(assertReferencesLive(client, 'co1', lineRefs))
      .rejects.toThrow('Product Ring 22K is deleted.');
  });

  it('central posting backstop refuses a deleted party', async () => {
    const posting = new PostingService();
    await expect(posting.applyPartyDelta(client as any, 'co1', 'p1', '1', '0'))
      .rejects.toThrow('Party Ahmed Jewellers is deleted. Restore it or change party.');
  });
});
