import * as fs from 'fs';
import * as path from 'path';
import { PartyBalanceTransfersService } from './party-balance-transfers.service';
import { PostingService } from '../posting/posting.service';
import { NumberingService } from '../numbering/numbering.service';
import { AuditService } from '../audit/audit.service';

/**
 * Party balance transfer approval (owner plan, 24 Dec 2026; Lane B).
 * Worked example: party advance -3 g at counter B, due 4 g at
 * counter A; B sends a 3 g advance transfer (-3 signed) to A —
 * pending moves nothing, A's approval leaves B at 0, A due 1 g.
 * Fake client implements the SQL semantics in memory (no Postgres
 * in the sandbox); Posting/Numbering/Audit are the real services.
 */
const CO = 'co-1';
const BR = 'br-1';
const A = 'ctr-a';
const B = 'ctr-b';
const C = 'ctr-c';
const PARTY = 'party-1';

function fakeDb() {
  const buckets = new Map<string, { gold: number; amount: number }>([
    [A, { gold: 4, amount: 0 }],
    [B, { gold: -3, amount: -5000 }],
    [C, { gold: 0, amount: 0 }],
  ]);
  const counters: Record<string, any> = {
    [A]: { id: A, branch_id: BR, name: 'Counter A' },
    [B]: { id: B, branch_id: BR, name: 'Counter B' },
    [C]: { id: C, branch_id: BR, name: 'Counter C' },
  };
  const assigned: Record<string, string> = { 'emp-a': A, 'emp-b': B, 'emp-c': C };
  const names: Record<string, string> = {
    'emp-a': 'Employee A', 'emp-b': 'Employee B', 'emp-c': 'Employee C', mgr: 'Manager',
  };
  const transfers = new Map<string, any>();
  const audit: any[] = [];
  const docCounters = new Map<string, number>();
  let seq = 0;

  const joined = (t: any) => ({
    ...t,
    party_name: 'Test Party', branch_name: 'Main Branch',
    from_counter_name: counters[t.from_counter_id].name,
    to_counter_name: counters[t.to_counter_id].name,
    requested_by_name: names[t.requested_by] ?? null,
    approved_by_name: t.approved_by ? names[t.approved_by] : null,
    rejected_by_name: t.rejected_by ? names[t.rejected_by] : null,
    cancelled_by_name: t.cancelled_by ? names[t.cancelled_by] : null,
  });

  const query = jest.fn(async (sql: string, params: any[] = []) => {
    const s = sql.replace(/\s+/g, ' ');
    if (/AS name FROM .*deleted_at IS NOT NULL/.test(s)) return { rows: [], rowCount: 0 };
    if (/INSERT INTO audit_log/.test(s)) { audit.push(params); return { rows: [], rowCount: 1 }; }
    if (/INSERT INTO doc_counters/.test(s)) {
      const key = params.join('|');
      const n = (docCounters.get(key) ?? 0) + 1;
      docCounters.set(key, n);
      return { rows: [{ last_no: n }], rowCount: 1 };
    }
    if (/SELECT code FROM branches/.test(s)) return { rows: [{ code: 'MB-001' }], rowCount: 1 };
    if (/FROM parties WHERE id = \$1 AND company_id = \$2 AND deleted_at IS NULL/.test(s)) {
      return { rows: params[0] === PARTY ? [{ id: PARTY, name: 'Test Party' }] : [], rowCount: 1 };
    }
    if (/FROM parties WHERE id = \$1 AND company_id = \$2/.test(s)) {
      return { rows: params[0] === PARTY ? [{}] : [], rowCount: 1 };
    }
    if (/FROM employee_counters ec JOIN cash_counters/.test(s)) {
      const counterId = assigned[params[1]];
      if (!counterId) return { rows: [], rowCount: 0 };
      return { rows: [{ counter_id: counterId, branch_id: BR, name: counters[counterId].name }], rowCount: 1 };
    }
    if (/is_mine/.test(s) && /FROM cash_counters c/.test(s)) {
      const rows = (params[1] as string[])
        .filter((id) => counters[id])
        .map((id) => ({ ...counters[id], is_mine: assigned[params[2]] === id }));
      return { rows, rowCount: rows.length };
    }
    if (/SELECT id, name FROM cash_counters/.test(s)) {
      const rows = (params[1] as string[]).filter((id) => counters[id])
        .map((id) => ({ id, name: counters[id].name }));
      return { rows, rowCount: rows.length };
    }
    if (/gold_balance::text AS gold/.test(s) && /FROM party_counter_balances/.test(s)) {
      const b = buckets.get(params[3]);
      return {
        rows: b ? [{ gold: b.gold.toFixed(3), amount: b.amount.toFixed(2) }] : [],
        rowCount: b ? 1 : 0,
      };
    }
    if (/SELECT counter_id FROM party_counter_balances/.test(s)) return { rows: [], rowCount: 0 };
    if (/INSERT INTO party_counter_balances/.test(s)) {
      const b = buckets.get(params[2]) ?? { gold: 0, amount: 0 };
      b.gold += Number(params[4]); b.amount += Number(params[5]);
      buckets.set(params[2], b);
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO party_balance_transfer_requests/.test(s)) {
      const id = `pbt-${++seq}`;
      transfers.set(id, {
        id, company_id: params[0], branch_id: params[1], party_id: params[2],
        from_counter_id: params[3], to_counter_id: params[4],
        gold: params[5], amount: params[6], status: 'pending',
        company_doc_no: params[7], branch_serial_no: params[8], note: params[9],
        requested_by: params[10], requested_at: new Date(), approved_by: null,
        approved_at: null, rejected_by: null, rejected_at: null, reject_reason: null,
        cancelled_by: null, cancelled_at: null, cancel_reason: null,
        deleted_at: null, deleted_by: null, delete_reason: null,
        created_at: new Date(seq * 1000),
      });
      return { rows: [{ id }], rowCount: 1 };
    }
    if (/party_name/.test(s) && /t\.id = \$1/.test(s)) {
      const t = transfers.get(params[0]);
      const wantDeleted = params[2];
      const ok = t && (!!t.deleted_at === !!wantDeleted);
      return { rows: ok ? [joined(t)] : [], rowCount: ok ? 1 : 0 };
    }
    if (/party_name/.test(s)) {
      const [, deleted, status, branchId, manager, myCounter] = params;
      const rows = [...transfers.values()]
        .filter((t) => !!t.deleted_at === !!deleted)
        .filter((t) => !status || t.status === status)
        .filter((t) => !branchId || t.branch_id === branchId)
        .filter((t) => manager || t.from_counter_id === myCounter || t.to_counter_id === myCounter)
        .map(joined);
      return { rows, rowCount: rows.length };
    }
    if (/SELECT \* FROM party_balance_transfer_requests/.test(s)) {
      const t = transfers.get(params[0]);
      const wantDeleted = /deleted_at IS NOT NULL/.test(s);
      const ok = t && (!!t.deleted_at === wantDeleted);
      return { rows: ok ? [{ ...t }] : [], rowCount: ok ? 1 : 0 };
    }
    if (/UPDATE party_balance_transfer_requests/.test(s)) {
      const id = params.find((p) => transfers.has(p));
      const t = transfers.get(id);
      const status = /status = '(\w+)'/.exec(s)?.[1];
      if (status) {
        t.status = status;
        if (status === 'approved') { t.approved_by = params[0]; t.approved_at = new Date(); }
        if (status === 'rejected') { t.rejected_by = params[0]; t.rejected_at = new Date(); t.reject_reason = params[1]; }
        if (status === 'cancelled') { t.cancelled_by = params[0]; t.cancelled_at = new Date(); t.cancel_reason = params[1]; }
      } else if (/deleted_at = now\(\)/.test(s)) {
        t.deleted_at = new Date(); t.deleted_by = params[0]; t.delete_reason = params[1];
      } else if (/deleted_at = NULL/.test(s)) {
        t.deleted_at = null; t.deleted_by = null; t.delete_reason = null;
      }
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });

  const client = { query };
  return {
    buckets, transfers, audit,
    db: { withTenant: async (_co: string, work: any) => work(client) },
  };
}

const user = (employeeId: string, rights = ['counters.view'], over: any = {}) => ({
  employeeId, companyId: CO, branchId: BR, sessionId: 'ses-1', deviceId: null,
  isPlatform: false, roles: [], rights, revokedRights: [], modules: [], pages: [],
  totpPending: false, ...over,
}) as any;
const empA = user('emp-a');
const empB = user('emp-b');
const empC = user('emp-c');
const mgr = user('mgr', ['counters.view', 'counters.manage']);

function makeSvc() {
  const fake = fakeDb();
  const svc = new PartyBalanceTransfersService(
    fake.db as any, new AuditService(), new NumberingService(), new PostingService(),
  );
  return { fake, svc };
}

describe('party balance transfer approval (0078)', () => {
  it('example: B advance -3 pending stays, A approves -> B 0, A due 1', async () => {
    const { fake, svc } = makeSvc();
    const created = await svc.create(empB, {
      partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-3', amount: '0',
    });
    expect(created.status).toBe('pending');
    expect(created.company_doc_no).toMatch(/^PBT-\d{4}-000001$/);
    expect(created.branch_serial_no).toMatch(/^PBT-MB-001-\d{4}-000001$/);
    expect(created.can_approve).toBe(false); // sender cannot approve
    // Pending: nothing moved.
    expect(fake.buckets.get(B)!.gold).toBe(-3);
    expect(fake.buckets.get(A)!.gold).toBe(4);

    await expect(svc.approve(empB, created.id)).rejects.toThrow(/receiving counter/);
    await expect(svc.approve(empC, created.id)).rejects.toThrow(/receiving counter/);
    expect(fake.buckets.get(B)!.gold).toBe(-3);

    const approved = await svc.approve(empA, created.id);
    expect(approved.status).toBe('approved');
    expect(approved.approved_by).toBe('emp-a');
    expect(fake.buckets.get(B)!.gold).toBe(0);
    expect(fake.buckets.get(A)!.gold).toBe(1);
    // Overall unchanged (4 + -3 = 1 before and after): no netting,
    // only the counter split moved.
    expect(fake.buckets.get(A)!.gold + fake.buckets.get(B)!.gold).toBe(1);
    expect(fake.audit.map((p) => p[9])).toEqual(['create', 'approve']);
    await expect(svc.approve(empA, created.id)).rejects.toThrow(/Only a pending/);
    await expect(svc.softDelete(mgr, created.id, 'mistake')).rejects.toThrow(/cannot be deleted/);
  });

  it('sign-aware validation: due, advance, exceeds, zero, decimals', async () => {
    const { svc } = makeSvc();
    // A due 4: sending 5 exceeds; sending an advance A does not hold.
    await expect(svc.create(empA, { partyId: PARTY, fromCounterId: A, toCounterId: B, gold: '5' }))
      .rejects.toThrow(/exceeds/);
    await expect(svc.create(empA, { partyId: PARTY, fromCounterId: A, toCounterId: B, gold: '-1' }))
      .rejects.toThrow(/no gold advance/);
    // B advance amount Rs 5,000: -6000 exceeds, +100 wrong sign.
    await expect(svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, amount: '-6000' }))
      .rejects.toThrow(/exceeds/);
    await expect(svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, amount: '100' }))
      .rejects.toThrow(/no amount due/);
    await expect(svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '0', amount: '0' }))
      .rejects.toThrow(/Enter a gold or amount/);
    await expect(svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-1.0001' }))
      .rejects.toThrow(/decimal/);
    await expect(svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, amount: '-100.50' }))
      .rejects.toThrow(/whole number/);
    await expect(svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: B, gold: '-1' }))
      .rejects.toThrow(/must differ/);
    // Exact advance amount moves cleanly.
    const ok = await svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, amount: '-5000' });
    const approved = await svc.approve(empA, ok.id);
    expect(approved.status).toBe('approved');
  });

  it('sender rule, Manager both sides, Owner/no-right refused', async () => {
    const { fake, svc } = makeSvc();
    await expect(svc.create(empA, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-1' }))
      .rejects.toThrow(/assigned counter/);
    const byMgr = await svc.create(mgr, { partyId: PARTY, fromCounterId: A, toCounterId: B, gold: '2' });
    const approved = await svc.approve(mgr, byMgr.id);
    expect(approved.status).toBe('approved');
    expect(fake.buckets.get(A)!.gold).toBe(2);
    expect(fake.buckets.get(B)!.gold).toBe(-1);
    const owner = user('owner', ['*'], { roles: ['Owner'] });
    await expect(svc.create(owner, { partyId: PARTY, fromCounterId: A, toCounterId: B, gold: '1' }))
      .rejects.toThrow(/do not run operations/);
    await expect(svc.list(user('emp-a', []))).rejects.toThrow(/counters\.view/);
  });

  it('reject needs reason + receiver; cancel by requester; balances stay', async () => {
    const { fake, svc } = makeSvc();
    const t1 = await svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-2' });
    await expect(svc.reject(empA, t1.id, '')).rejects.toThrow(/Reject reason/);
    await expect(svc.reject(empB, t1.id, 'not mine')).rejects.toThrow(/receiving counter/);
    const rejected = await svc.reject(empA, t1.id, 'Party will settle here');
    expect(rejected.status).toBe('rejected');
    expect(rejected.reject_reason).toBe('Party will settle here');
    expect(fake.buckets.get(B)!.gold).toBe(-3);
    expect(fake.buckets.get(A)!.gold).toBe(4);

    const t2 = await svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-1' });
    await expect(svc.cancel(empA, t2.id)).rejects.toThrow(/cancel/);
    const cancelled = await svc.cancel(empB, t2.id, 'Raised by mistake');
    expect(cancelled.status).toBe('cancelled');
    expect(fake.audit.map((p) => p[9])).toEqual(['create', 'reject', 'create', 'cancel']);
  });

  it('approval revalidates: balance moved since request -> refused, stays pending', async () => {
    const { fake, svc } = makeSvc();
    const t = await svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-3' });
    fake.buckets.get(B)!.gold = -1; // party settled 2 g at B meanwhile
    await expect(svc.approve(empA, t.id)).rejects.toThrow(/exceeds/);
    expect(fake.transfers.get(t.id).status).toBe('pending');
    expect(fake.buckets.get(A)!.gold).toBe(4);
  });

  it('visibility, soft delete + restore of a pending request', async () => {
    const { svc } = makeSvc();
    const t = await svc.create(empB, { partyId: PARTY, fromCounterId: B, toCounterId: A, gold: '-1' });
    expect(await svc.list(empC)).toHaveLength(0);
    expect(await svc.list(empA, { status: 'pending' })).toHaveLength(1);
    expect(await svc.list(mgr)).toHaveLength(1);
    await expect(svc.details(empC, t.id)).rejects.toThrow(/other counters/);
    await svc.softDelete(empB, t.id, 'Duplicate request');
    expect(await svc.list(mgr)).toHaveLength(0);
    expect(await svc.list(mgr, { deleted: true })).toHaveLength(1);
    const restored = await svc.restore(empB, t.id);
    expect(restored.status).toBe('pending');
    expect(await svc.list(mgr)).toHaveLength(1);
  });

  it('migration 0078 shape: statuses, signed legs, dual numbers, RLS, soft delete', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '../../../../db/migrations/0078_party_balance_transfer_requests.sql'),
      'utf8',
    );
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS party_balance_transfer_requests/);
    expect(sql).toMatch(/status IN \('pending','approved','rejected','cancelled'\)/);
    expect(sql).toMatch(/from_counter_id  uuid NOT NULL REFERENCES cash_counters/);
    expect(sql).toMatch(/to_counter_id    uuid NOT NULL REFERENCES cash_counters/);
    expect(sql).toMatch(/CHECK \(from_counter_id <> to_counter_id\)/);
    expect(sql).toMatch(/CHECK \(gold <> 0 OR amount <> 0\)/);
    expect(sql).toMatch(/company_doc_no/);
    expect(sql).toMatch(/branch_serial_no/);
    expect(sql).toMatch(/requested_by/);
    expect(sql).toMatch(/approved_by/);
    expect(sql).toMatch(/reject_reason/);
    expect(sql).toMatch(/deleted_at/);
    expect(sql).toMatch(/ALTER TABLE party_balance_transfer_requests ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/CREATE POLICY tenant_isolation ON party_balance_transfer_requests/);
  });
});
