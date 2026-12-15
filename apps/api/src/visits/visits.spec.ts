import { ensureVisitForPosting } from './visit-posting';
import { computeVisitTotals, visitEntryLabel } from './visits';
import { VisitsService } from './visits.service';
import { assertPanelAccess } from '../auth/rights';

/**
 * Customer Visits (owner, 16 Dec 2026): multi-entry sitting groups
 * into one visit, single transaction auto-creates, return after
 * close lands in a new visit, rights/Owner/revoke/package gates.
 * In-memory fake PoolClient — SQL compile/test-verified only.
 */

interface Doc { id: string; branch_id: string; party_id: string; counter_session_id?: string | null }

function postingHarness(docs: Record<string, Doc>) {
  const visits: any[] = [];
  const links: any[] = [];
  const counters = new Map<string, number>();
  let seq = 0;
  const client = {
    query: async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      if (flat.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
      if (flat.startsWith('SELECT visit_id FROM customer_visit_documents')) {
        const [, table, id] = params;
        const l = links.find((x) => x.entity_table === table && x.entity_id === id && !x.deleted_at);
        return { rows: l ? [{ visit_id: l.visit_id }] : [], rowCount: l ? 1 : 0 };
      }
      if (flat.startsWith('SELECT branch_id, party_id')) {
        const table = flat.match(/FROM (\w+)/)![1];
        const doc = docs[`${table}:${params[0]}`];
        return { rows: doc ? [{ ...doc, counter_session_id: doc.counter_session_id ?? null }] : [], rowCount: doc ? 1 : 0 };
      }
      if (flat.startsWith("UPDATE customer_visits SET status = 'closed'")) {
        return { rows: [], rowCount: 0 };
      }
      if (flat.startsWith('SELECT id, visit_no FROM customer_visits')) {
        const [, partyId, branchId, sessionId] = params;
        const open = visits
          .filter((v) => v.party_id === partyId && v.branch_id === branchId && v.status === 'open'
            && (!v.counter_session_id || !sessionId || v.counter_session_id === sessionId))
          .sort((a, b) => (b.counter_session_id === sessionId ? 1 : 0) - (a.counter_session_id === sessionId ? 1 : 0));
        return { rows: open.slice(0, 1).map((v) => ({ id: v.id, visit_no: v.visit_no })), rowCount: open.length ? 1 : 0 };
      }
      if (flat.startsWith('SELECT code FROM branches')) return { rows: [{ code: 'MB' }], rowCount: 1 };
      if (flat.startsWith('SELECT id FROM parties')) return { rows: [{ id: params[0] }], rowCount: 1 };
      if (flat.startsWith('INSERT INTO doc_counters')) {
        const key = params.join(':');
        const n = (counters.get(key) ?? 0) + 1;
        counters.set(key, n);
        return { rows: [{ last_no: n }], rowCount: 1 };
      }
      if (flat.includes('FROM party_balances')) {
        return { rows: [{ gold: '5.000', amount: '1000.00' }], rowCount: 1 };
      }
      if (flat.startsWith('SELECT counter_id FROM counter_sessions')) {
        return { rows: [{ counter_id: 'counter-1' }], rowCount: 1 };
      }
      if (flat.startsWith('INSERT INTO customer_visits')) {
        const v = {
          id: `visit-${++seq}`, company_id: params[0], branch_id: params[1],
          party_id: params[2], counter_id: params[3], counter_session_id: params[4],
          visit_no: params[5], branch_serial_no: params[6], status: 'open',
          opening_gold: params[8], opening_cash: params[9], deleted_at: null,
        };
        visits.push(v);
        return { rows: [v], rowCount: 1 };
      }
      if (flat.startsWith('INSERT INTO customer_visit_documents')) {
        const [, visit_id, entity_table, entity_id] = params;
        if (!links.some((l) => l.entity_table === entity_table && l.entity_id === entity_id && !l.deleted_at)) {
          links.push({ visit_id, entity_table, entity_id, deleted_at: null });
        }
        return { rows: [], rowCount: 1 };
      }
      if (flat.startsWith('INSERT INTO audit_log')) return { rows: [], rowCount: 1 };
      throw new Error(`unhandled SQL in fake: ${flat.slice(0, 120)}`);
    },
  };
  return { client: client as any, visits, links };
}

const doc = (id: string, session: string | null = 'ses-1'): Doc =>
  ({ id, branch_id: 'br-1', party_id: 'party-1', counter_session_id: session });

describe('customer visits — posting grouping', () => {
  it('GC + GC + GCJ + Payment in one sitting = 4 documents, ONE visit', async () => {
    const { client, visits, links } = postingHarness({
      'gold_cast_documents:gc-1': doc('gc-1'),
      'gold_cast_documents:gc-2': doc('gc-2'),
      'gold_cast_jewellery_documents:gcj-1': doc('gcj-1'),
      'gold_cash_documents:gp-1': doc('gp-1'),
    });
    const ids: (string | null)[] = [];
    for (const [table, id] of [
      ['gold_cast_documents', 'gc-1'], ['gold_cast_documents', 'gc-2'],
      ['gold_cast_jewellery_documents', 'gcj-1'], ['gold_cash_documents', 'gp-1'],
    ] as const) {
      ids.push(await ensureVisitForPosting(client, {
        companyId: 'co-1', partyId: 'party-1', entityTable: table, entityId: id,
      }));
    }
    expect(new Set(ids).size).toBe(1);
    expect(visits).toHaveLength(1);
    expect(visits[0].visit_no).toMatch(/^VIS-\d{4}-000001$/);
    expect(visits[0].branch_serial_no).toMatch(/^VIS-MB-\d{4}-000001$/);
    expect(visits[0].opening_gold).toBe('5.000'); // snapshot before first posting
    expect(links).toHaveLength(4);
  });

  it('single GCJ transaction silently auto-creates its visit', async () => {
    const { client, visits, links } = postingHarness({
      'gold_cast_jewellery_documents:gcj-9': doc('gcj-9', null),
    });
    const id = await ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1',
      entityTable: 'gold_cast_jewellery_documents', entityId: 'gcj-9',
    });
    expect(id).toBe(visits[0].id);
    expect(links).toHaveLength(1);
    // Second delta for the same document (e.g. melting loss) reuses the link.
    const again = await ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1',
      entityTable: 'gold_cast_jewellery_documents', entityId: 'gcj-9',
    });
    expect(again).toBe(id);
    expect(visits).toHaveLength(1);
  });

  it('return after the visit closed lands in a NEW visit', async () => {
    const { client, visits, links } = postingHarness({
      'gold_cast_documents:gc-1': doc('gc-1'),
      'gold_cast_documents:gcr-1': doc('gcr-1'),
    });
    const first = await ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1', entityTable: 'gold_cast_documents', entityId: 'gc-1',
    });
    visits[0].status = 'closed'; // operator closed the sitting
    const second = await ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1', entityTable: 'gold_cast_documents', entityId: 'gcr-1',
    });
    expect(second).not.toBe(first);
    expect(visits).toHaveLength(2);
    expect(links.map((l) => l.visit_id)).toEqual([first, second]);
  });

  it('same party at a different counter session is a separate visit', async () => {
    const { client, visits } = postingHarness({
      'gold_cash_documents:a': doc('a', 'ses-1'),
      'gold_cash_documents:b': doc('b', 'ses-2'),
    });
    const a = await ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1', entityTable: 'gold_cash_documents', entityId: 'a',
    });
    const b = await ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1', entityTable: 'gold_cash_documents', entityId: 'b',
    });
    expect(b).not.toBe(a);
    expect(visits).toHaveLength(2);
  });

  it('non-party families are never grouped', async () => {
    const { client, visits } = postingHarness({});
    await expect(ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1', entityTable: 'expense_documents', entityId: 'e-1',
    })).resolves.toBeNull();
    await expect(ensureVisitForPosting(client, {
      companyId: 'co-1', partyId: 'party-1', entityTable: 'opening_balance_documents', entityId: 'o-1',
    })).resolves.toBeNull();
    expect(visits).toHaveLength(0);
  });
});

describe('customer visits — totals and labels', () => {
  it('running gold/cash balances across the sitting', () => {
    const { totals, running } = computeVisitTotals('5.000', '1000.00', [
      { gold_delta: '-10.000', cash_delta: '0.00' },       // Gold Cast out
      { gold_delta: '-2.500', cash_delta: '5000.00' },     // Gold Cast 2
      { gold_delta: '3.000', cash_delta: '-2000.00' },     // GCJ
      { gold_delta: '0.000', cash_delta: '-4000.00' },     // Payment
    ]);
    expect(running.map((r) => r.running_gold)).toEqual(['-5.000', '-7.500', '-4.500', '-4.500']);
    expect(running.map((r) => r.running_cash)).toEqual(['1000.00', '6000.00', '4000.00', '0.00']);
    expect(totals).toMatchObject({
      entry_count: 4, gold_in: '3.000', gold_out: '12.500', gold_net: '-9.500',
      cash_in: '5000.00', cash_out: '6000.00', cash_net: '-1000.00',
      closing_gold: '-4.500', closing_cash: '0.00',
    });
  });

  it('labels split Gold/Cash kind and mark returns', () => {
    expect(visitEntryLabel('gold_cash_documents', { kind: 'payment' })).toBe('Gold/Cash Payment');
    expect(visitEntryLabel('gold_cash_documents', { kind: 'receive', is_return: true }))
      .toBe('Gold/Cash Receive Return');
    expect(visitEntryLabel('gold_cast_documents', { is_return: true })).toBe('Gold Cast Return');
  });
});

describe('customer visits — rights', () => {
  const svc = new VisitsService({} as any, { log: jest.fn() } as any);
  const base: any = {
    employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's',
    deviceId: null, isPlatform: false, roles: ['Manager'],
    rights: ['visits.view', 'visits.add', 'visits.close'], revokedRights: [],
    modules: ['visits'], pages: ['visits'], totpPending: false,
  };

  it('employee with the action right passes, without it refused', () => {
    expect(() => svc.requireVisitRight(base, 'close')).not.toThrow();
    expect(() => svc.requireVisitRight(base, 'reopen')).toThrow(/Missing right: visits\.reopen/);
  });

  it('visits.manage implies close/reopen; individual revoke wins over manage', () => {
    const mgr = { ...base, rights: ['visits.manage'] };
    expect(() => svc.requireVisitRight(mgr, 'close')).not.toThrow();
    expect(() => svc.requireVisitRight(mgr, 'reopen')).not.toThrow();
    const revoked = { ...mgr, revokedRights: ['visits.close'] };
    expect(() => svc.requireVisitRight(revoked, 'close')).toThrow(/Missing right/);
  });

  it('Owner views/prints/exports only — operations refused', () => {
    const owner = { ...base, roles: ['Owner'], rights: ['*'] };
    expect(() => svc.requireVisitRight(owner, 'view')).not.toThrow();
    expect(() => svc.requireVisitRight(owner, 'print')).not.toThrow();
    expect(() => svc.requireVisitRight(owner, 'export')).not.toThrow();
    expect(() => svc.requireVisitRight(owner, 'add')).toThrow(/do not run operations/);
    expect(() => svc.requireVisitRight(owner, 'close')).toThrow(/do not run operations/);
    expect(() => assertPanelAccess(owner, 'GET', '/api/visits')).not.toThrow();
    expect(() => assertPanelAccess(owner, 'POST', '/api/visits')).toThrow(/do not run operations/);
    expect(() => assertPanelAccess(base, 'POST', '/api/visits')).not.toThrow();
  });

  it('package gate: visits module absent from package refuses view', () => {
    const noModule = { ...base, modules: ['gold_cast'] };
    expect(() => svc.requireVisitRight(noModule, 'view')).toThrow(/not in your company's package/);
  });
});
