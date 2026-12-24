import * as fs from 'fs';
import * as path from 'path';
import { PostingService } from './posting.service';

/**
 * Counter-wise party balances (owner plan, 24 Dec 2026; migration
 * 0077). The worked example: party owes 4 g at counter A and 3 g at
 * counter B; pays/receives 6 g at B -> B becomes 3 g advance (-3),
 * A still owes 4, overall 1. Overall always equals the sum of the
 * counter buckets; counters never net automatically. The fake
 * client implements the posting SQL semantics in memory (no
 * Postgres in the sandbox — SQL shape is asserted separately).
 */
const CO = 'co-1';
const BR = 'br-1';
const A = 'ctr-a';
const B = 'ctr-b';
const PARTY = 'party-1';

function fakeClient() {
  const overall = new Map<string, { gold: number; amount: number }>();
  const buckets = new Map<string, { gold: number; amount: number }>();
  const ledger: any[] = [];
  const movements: any[] = [];
  const sessions: Record<string, any> = {
    'ses-a': { counter_id: A, branch_id: BR, closed_at: null },
    'ses-b': { counter_id: B, branch_id: BR, closed_at: null },
  };
  const counters: Record<string, any> = {
    [A]: { id: A, branch_id: BR, name: 'Counter A' },
    [B]: { id: B, branch_id: BR, name: 'Counter B' },
  };
  const assigned: Record<string, string> = { 'emp-a': A, 'emp-b': B };
  const key = (branch: any, counter: any, party: string) => `${branch ?? ''}|${counter ?? ''}|${party}`;
  const bal = (m: Map<string, any>, k: string) => {
    if (!m.has(k)) m.set(k, { gold: 0, amount: 0 });
    return m.get(k);
  };

  const query = jest.fn(async (sql: string, params: any[] = []) => {
    const s = sql.replace(/\s+/g, ' ');
    if (/AS name FROM .*deleted_at IS NOT NULL/.test(s)) return { rows: [], rowCount: 0 };
    if (/FROM parties WHERE id = \$1 AND company_id = \$2/.test(s)) {
      return { rows: params[0] === PARTY ? [{}] : [], rowCount: 1 };
    }
    if (/FROM counter_sessions WHERE id = \$1 AND company_id = \$2/.test(s)) {
      const row = sessions[params[0]];
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (/SELECT 1 FROM employee_counters WHERE employee_id/.test(s)) {
      const ok = assigned[params[0]] === params[1];
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/FROM employee_counters ec JOIN cash_counters/.test(s)) {
      const counterId = assigned[params[1]];
      if (!counterId) return { rows: [], rowCount: 0 };
      if (params[2] && counters[counterId].branch_id !== params[2]) return { rows: [], rowCount: 0 };
      return { rows: [{ counter_id: counterId, branch_id: BR, name: counters[counterId].name }], rowCount: 1 };
    }
    if (/FROM cash_counters WHERE id = \$1 AND company_id = \$2/.test(s)) {
      const row = counters[params[0]];
      return { rows: row ? [{ branch_id: row.branch_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (/SELECT 1 FROM branches WHERE id/.test(s)) return { rows: [{}], rowCount: 1 };
    if (/FROM cash_counters WHERE company_id = \$1 AND branch_id = \$2/.test(s)) {
      return { rows: [{ id: A }], rowCount: 1 }; // branch default = first live counter
    }
    if (/INSERT INTO party_balances .*DO NOTHING/.test(s)) {
      bal(overall, params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (/SELECT gold_balance::text AS gold.*FROM party_balances WHERE party_id/.test(s)) {
      const b = bal(overall, params[0]);
      return { rows: [{ gold: b.gold.toFixed(3), amount: b.amount.toFixed(2) }], rowCount: 1 };
    }
    if (/FROM party_counter_balances WHERE company_id/.test(s)) {
      const b = buckets.get(key(params[2], params[3], params[1]));
      return {
        rows: b ? [{ gold: b.gold.toFixed(3), amount: b.amount.toFixed(2) }] : [],
        rowCount: b ? 1 : 0,
      };
    }
    if (/INSERT INTO party_counter_balances/.test(s)) {
      const b = bal(buckets, key(params[1], params[2], params[3]));
      b.gold += Number(params[4]); b.amount += Number(params[5]);
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO party_balances/.test(s)) {
      const b = bal(overall, params[0]);
      b.gold += Number(params[2]); b.amount += Number(params[3]);
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO party_ledger_entries/.test(s)) { ledger.push(params); return { rows: [], rowCount: 1 }; }
    if (/INSERT INTO counter_movements/.test(s)) { movements.push(params); return { rows: [], rowCount: 1 }; }
    return { rows: [], rowCount: 1 };
  });

  return {
    query, overall, buckets, ledger, movements,
    bucketGold: (counter: string | null, branch: string | null = BR) =>
      buckets.get(key(branch, counter, PARTY))?.gold ?? 0,
    overallGold: () => overall.get(PARTY)?.gold ?? 0,
    sumBuckets: () => [...buckets.values()].reduce((n, b) => n + b.gold, 0),
  };
}

const ref = (over: any = {}) => ({
  entityTable: 'opening_balance_documents', entityId: 'doc-1',
  documentNo: 'OB-1', docDate: '2026-12-24', branchId: BR, ...over,
});

describe('counter-wise party balances (0077)', () => {
  const svc = new PostingService();

  it('worked example: A owes 4, B owes 3, receive 6 at B -> B -3 advance, A 4, overall 1', async () => {
    const c = fakeClient();
    await svc.applyPartyDelta(c as any, CO, PARTY, '4', '0', ref({ counterId: A, preferEmployeeCounter: false }));
    await svc.applyPartyDelta(c as any, CO, PARTY, '3', '0', ref({ counterId: B, preferEmployeeCounter: false }));
    expect(c.overallGold()).toBe(7);

    // Receive 6 g at counter B (its session, its assigned employee).
    await svc.applyPartyDelta(c as any, CO, PARTY, '-6', '0', ref({
      entityTable: 'gold_cash_documents', counterSessionId: 'ses-b', employeeId: 'emp-b',
    }));
    expect(c.bucketGold(B)).toBe(-3);
    expect(c.bucketGold(A)).toBe(4);
    expect(c.overallGold()).toBe(1);
    expect(c.sumBuckets()).toBe(c.overallGold());

    // Settlement basis at B is the counter balance; overall separate.
    const atB = await svc.partyBalanceForUpdate(c as any, CO, PARTY, {
      branchId: BR, counterSessionId: 'ses-b', employeeId: 'emp-b',
    });
    expect(atB.gold).toBe('-3.000');
    expect(atB.counterGold).toBe('-3.000');
    expect(atB.overallGold).toBe('1.000');
    const atA = await svc.partyBalanceForUpdate(c as any, CO, PARTY, { branchId: BR, counterId: A });
    expect(atA.gold).toBe('4.000');

    // Ledger carries the counter context for counter-wise reports.
    const last = c.ledger[c.ledger.length - 1];
    expect(last[8]).toBe(BR); expect(last[9]).toBe(B);
    expect(last[10]).toBe('ses-b'); expect(last[11]).toBe('emp-b');
  });

  it('plain employee posting on another counter session is refused, nothing moves', async () => {
    const c = fakeClient();
    await svc.applyPartyDelta(c as any, CO, PARTY, '3', '0', ref({ counterId: B, preferEmployeeCounter: false }));
    await expect(svc.applyPartyDelta(c as any, CO, PARTY, '-1', '0', ref({
      entityTable: 'gold_cash_documents', counterSessionId: 'ses-b', employeeId: 'emp-a',
    }))).rejects.toThrow(/assigned counter/);
    expect(c.bucketGold(B)).toBe(3);
    expect(c.overallGold()).toBe(3);
    // Manager authorised for all counters in the branch.
    await svc.applyPartyDelta(c as any, CO, PARTY, '-1', '0', ref({
      entityTable: 'gold_cash_documents', counterSessionId: 'ses-b',
      employeeId: 'emp-a', mayUseAnyCounter: true,
    }));
    expect(c.bucketGold(B)).toBe(2);
  });

  it('return hits the ORIGINAL counter whoever processes it', async () => {
    const c = fakeClient();
    await svc.applyPartyDelta(c as any, CO, PARTY, '4', '0', ref({
      entityTable: 'gold_cash_documents', counterSessionId: 'ses-a', employeeId: 'emp-a',
    }));
    // Employee of counter B processes the return; physical settlement
    // session differs, party reversal lands on original counter A.
    await svc.applyPartyDelta(c as any, CO, PARTY, '-4', '0', ref({
      entityTable: 'gold_cash_documents', counterSessionId: 'ses-a',
      employeeId: 'emp-b', originalCounter: true, preferEmployeeCounter: false,
    }));
    expect(c.bucketGold(A)).toBe(0);
    expect(c.bucketGold(B)).toBe(0);
    expect(c.overallGold()).toBe(0);
  });

  it('allocation fallbacks: employee counter, branch default, unassigned bucket', async () => {
    const c = fakeClient();
    // Session-less transaction by counter B's employee -> counter B.
    await svc.applyPartyDelta(c as any, CO, PARTY, '2', '0', ref({
      entityTable: 'conversion_documents', employeeId: 'emp-b',
    }));
    expect(c.bucketGold(B)).toBe(2);
    // Opening with no counter named -> branch default (A), overall kept.
    await svc.applyPartyDelta(c as any, CO, PARTY, '5', '0', ref({
      employeeId: 'emp-b', preferEmployeeCounter: false,
    }));
    expect(c.bucketGold(A)).toBe(5);
    // No context at all -> unassigned bucket, sum still = overall.
    await svc.applyPartyDelta(c as any, CO, PARTY, '1', '0');
    expect(c.bucketGold(null, null)).toBe(1);
    expect(c.sumBuckets()).toBe(c.overallGold());
  });

  it('counter movement settlement is own-counter gated centrally', async () => {
    const c = fakeClient();
    const move = (over: any = {}) => svc.applyCounterMovement(c as any, {
      companyId: CO, sessionId: 'ses-b', entityTable: 'gold_cash_documents',
      entityId: 'doc-9', documentNo: 'GR-1', dGold: '1', dAmount: '0', ...over,
    });
    await expect(move({ employeeId: 'emp-a' })).rejects.toThrow(/assigned counter/);
    await move({ employeeId: 'emp-b' });
    await move({ employeeId: 'emp-a', mayUseAnyCounter: true });
    expect(c.movements).toHaveLength(2);
  });

  it('migration 0077 shape: single counter, counter balances, RLS, backfill', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '../../../../db/migrations/0077_counter_bound_employee_party_counter_balances.sql'),
      'utf8',
    );
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS employee_counters_one_counter_per_employee/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS party_counter_balances/);
    expect(sql).toMatch(/COALESCE\(counter_id, '00000000-0000-0000-0000-000000000000'::uuid\)/);
    expect(sql).toMatch(/ALTER TABLE party_counter_balances ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/CREATE POLICY tenant_isolation ON party_counter_balances/);
    expect(sql).toMatch(/INSERT INTO party_counter_balances[\s\S]*NOT EXISTS/);
    expect(sql).toMatch(/ALTER TABLE opening_balance_lines\s+ADD COLUMN IF NOT EXISTS counter_id/);
    expect(sql).toMatch(/party_ledger_entries ADD COLUMN IF NOT EXISTS counter_id/);
  });
});
