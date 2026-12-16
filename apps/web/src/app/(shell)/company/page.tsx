'use client';
import { ShortcutGuide } from './page-shortcuts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { WaitState } from '@/components/vault-wheel';
import {
  NO_BRANCH_MESSAGE, assignedBranchesOf, branchLabel, isManagementAccount,
  singleBranchIdOf, type MeBranchInfo,
} from '@/lib/assigned-branch';

// Dashboard total-business boxes (owner, 15 Dec 2026; plans
// goldvault-employee-dashboard-business-boxes-plan.md and
// goldvault-dashboard-remove-receivables-plan.md): three boxes only
// at the top — Net Business Position (growth), Assets, Liabilities —
// each divided Gold (g) | Amount (Rs), figures separate, never
// merged. No separate Receivables card (covered in Assets): the
// Assets box headline is followed by 3 lines — Stock, Cash,
// Receivable — each with its Gold and Amount, summing to the headline
// in each form. Branch selection one / many / all (remembered per
// account); date Today / Weekly / This Month / Custom, growth vs the
// previous same-length period. Existing per-branch detail stays below.
//
// API: GET /dashboard/business-summary
//   ?branchIds=all|<id,id,...>&period=today|week|month|custom&from=&to=
//   -> { period, from, to, asOf, previousPeriod, branchIds, branches,
//        allowedBranches, excludedBranchIds,
//        boxes: { net:{gold,amount,growth:{gold:{delta,pct,previous},
//                        amount:{delta,pct,previous}}},
//                 assets:{gold,amount,split:{stock,counter,receivable}},
//                 liabilities:{gold,amount,largestPayable:{partyId,name,gold,amount}},
//                 receivables:{gold,amount,overdue:{gold,amount},
//                              partiesWithBalance,receivableParties,partOfAssets} },
//        perBranch:[{branchId,branchName,goldRate,stockGold,stockAmount,
//                    counterGold,counterCash,netGold,netAmount}],
//        unallocatedPartyNet, missingRateBranchIds, previousNet }

interface Branch { id: string; name: string; code: string }
interface Dash {
  branchId: string; date: string;
  sales: any; purchases: any; cashInHand: any;
  overdueRepairs: number; overdueWorkshop: number; overdueMelting: number;
  partiesWithBalances: number; occasionsToday: number;
}
type Period = 'today' | 'week' | 'month' | 'custom';
interface Half { gold: number; amount: number }
interface Summary {
  net: Half & { growthGoldPct: number | null; growthAmountPct: number | null };
  assets: Half & { split: { stock: Half; counter: Half; receivable: Half } };
  liabilities: Half & { largest: { name: string; gold: number; amount: number } | null };
  perBranch: { id: string; name: string; netGold: number; netAmount: number }[];
  unallocatedPartyNet: Half | null;
  missingRateBranchIds: string[];
}

const num = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const half = (o: any): Half => ({ gold: num(o?.gold), amount: num(o?.amount) });
const pct = (v: any): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

function normalise(raw: any): Summary {
  const boxes = raw?.boxes ?? {};
  const net = boxes.net ?? {};
  const assets = boxes.assets ?? {};
  const split = assets.split ?? {};
  const liab = boxes.liabilities ?? {};
  const largest = liab.largestPayable ?? null;
  return {
    net: {
      ...half(net),
      growthGoldPct: pct(net.growth?.gold?.pct),
      growthAmountPct: pct(net.growth?.amount?.pct),
    },
    assets: {
      ...half(assets),
      split: { stock: half(split.stock), counter: half(split.counter), receivable: half(split.receivable) },
    },
    liabilities: {
      ...half(liab),
      largest: largest ? { name: String(largest.name ?? '—'), ...half(largest) } : null,
    },
    perBranch: (raw?.perBranch ?? []).map((b: any) => ({
      id: String(b.branchId ?? ''),
      name: String(b.branchName ?? 'Branch'),
      netGold: num(b.netGold),
      netAmount: num(b.netAmount),
    })),
    unallocatedPartyNet: raw?.unallocatedPartyNet ? half(raw.unallocatedPartyNet) : null,
    missingRateBranchIds: Array.isArray(raw?.missingRateBranchIds) ? raw.missingRateBranchIds.map(String) : [],
  };
}

const fmtG = (v: number) => `${v.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} g`;
const fmtRs = (v: number) => `Rs ${v.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

function Growth({ value }: { value: number | null }) {
  if (value === null) return <span className="gv-muted">—</span>;
  const up = value > 0;
  const flat = value === 0;
  return (
    <span style={{ color: flat ? 'var(--gv-muted)' : up ? 'var(--gv-ok)' : 'var(--gv-danger)', fontWeight: 600 }}>
      {flat ? '→' : up ? '↑' : '↓'} {Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}%
    </span>
  );
}

function Box({ title, gold, amount, goldSmall, amountSmall, footer }: {
  title: string; gold: React.ReactNode; amount: React.ReactNode;
  goldSmall?: React.ReactNode; amountSmall?: React.ReactNode; footer?: React.ReactNode;
}) {
  const halfStyle: React.CSSProperties = { padding: '0.25rem 0.75rem', minWidth: 0 };
  return (
    <section className="gv-card" style={{ padding: '0.9rem 0.25rem' }} aria-label={title}>
      <h4 style={{ margin: '0 0.75rem 0.5rem' }}>{title}</h4>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
        <div style={halfStyle}>
          <div className="gv-muted" style={{ fontSize: '0.8rem' }}>Gold</div>
          <div style={{ fontSize: '1.2rem', fontWeight: 700, overflowWrap: 'anywhere' }}>{gold}</div>
          {goldSmall && <div className="gv-muted" style={{ fontSize: '0.8rem', marginTop: '0.25rem' }}>{goldSmall}</div>}
        </div>
        <div style={{ ...halfStyle, borderLeft: '1px solid var(--gv-line)' }}>
          <div className="gv-muted" style={{ fontSize: '0.8rem' }}>Amount</div>
          <div style={{ fontSize: '1.2rem', fontWeight: 700, overflowWrap: 'anywhere' }}>{amount}</div>
          {amountSmall && <div className="gv-muted" style={{ fontSize: '0.8rem', marginTop: '0.25rem' }}>{amountSmall}</div>}
        </div>
      </div>
      {footer && <div style={{ margin: '0.5rem 0.75rem 0', fontSize: '0.85rem' }}>{footer}</div>}
    </section>
  );
}

function fmt(v: any): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') return v.toLocaleString();
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.length === 0 ? '—' : v.map(fmt).join(' · ');
  const parts: string[] = [];
  if (v.count !== undefined) parts.push(`${Number(v.count).toLocaleString()} docs`);
  if (v.amount !== undefined) parts.push(`Rs ${Number(v.amount).toLocaleString()}`);
  if (v.gold !== undefined) parts.push(`${Number(v.gold).toLocaleString()} g`);
  if (v.total !== undefined) parts.push(`Rs ${Number(v.total).toLocaleString()}`);
  return parts.length > 0 ? parts.join(' · ') : JSON.stringify(v);
}

const PERIODS: [Period, string][] = [
  ['today', 'Today'], ['week', 'Weekly'], ['month', 'This Month'], ['custom', 'Custom'],
];

export default function CompanyDashboardPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  // Single-branch employee (owner ruling, 16 Dec 2026): branch staff see
  // their own branch only, with no branch picker; Company Admin/Owner
  // keeps one/many/all branch selection. null until /auth/me answers.
  const [isManagement, setIsManagement] = useState<boolean | null>(null);
  const [ownBranch, setOwnBranch] = useState<{ id: string; name: string; code?: string | null } | null>(null);
  const [noBranch, setNoBranch] = useState(false);
  const [selected, setSelected] = useState<string[] | 'all'>('all');
  const [period, setPeriod] = useState<Period>('today');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [dash, setDash] = useState<Dash | null>(null);
  const [dashDenied, setDashDenied] = useState(false);
  const [error, setError] = useState('');
  const accountKey = useRef('account');

  // Branches assigned to this account (server-scoped) + remembered
  // selection/period for this account.
  useEffect(() => {
    (async () => {
      try {
        const [profile, me] = await Promise.all([
          api<{ branches: Branch[] }>('/company/profile'),
          api<any>('/auth/me').catch(() => null),
        ]);
        accountKey.current = String(me?.id ?? me?.employeeId ?? me?.email ?? 'account');
        setBranches(profile.branches);
        const management = isManagementAccount(me as MeBranchInfo | null);
        setIsManagement(management);
        if (!management) {
          const ownId = singleBranchIdOf(me as MeBranchInfo | null);
          const assigned = assignedBranchesOf(me as MeBranchInfo | null).find((b) => b.id === ownId);
          const profileBranch = profile.branches.find((b) => b.id === ownId);
          setOwnBranch(ownId ? (profileBranch ?? assigned ?? { id: ownId, name: '', code: null }) : null);
          setNoBranch(!ownId);
          setSelected(ownId ? [ownId] : []);
        }
        try {
          const savedSel = localStorage.getItem(`gv-dashboard-branches:${accountKey.current}`);
          if (management && savedSel && savedSel !== 'all') {
            const ids = JSON.parse(savedSel).filter((id: string) => profile.branches.some((b) => b.id === id));
            if (ids.length > 0) setSelected(ids);
          }
          const savedPeriod = localStorage.getItem(`gv-dashboard-period:${accountKey.current}`);
          const migrated = savedPeriod === 'weekly' ? 'week' : savedPeriod;
          if (migrated && PERIODS.some(([p]) => p === migrated)) setPeriod(migrated as Period);
        } catch { /* remembered selection is best-effort */ }
      } catch (err: any) { setError(err.message); }
    })();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(`gv-dashboard-branches:${accountKey.current}`, selected === 'all' ? 'all' : JSON.stringify(selected));
      localStorage.setItem(`gv-dashboard-period:${accountKey.current}`, period);
    } catch { /* best-effort */ }
  }, [selected, period]);

  const selectedIds = useMemo(
    () => (selected === 'all' ? branches.map((b) => b.id) : selected),
    [selected, branches],
  );
  const detailBranchId = selectedIds[0] ?? '';

  const loadSummary = useCallback(async () => {
    if (branches.length === 0) return;
    if (selectedIds.length === 0) { setSummary(null); return; }
    if (period === 'custom' && (!from || !to)) return;
    const q = new URLSearchParams({
      branchIds: isManagement && selected === 'all' ? 'all' : selectedIds.join(','),
      period,
    });
    if (period === 'custom') { q.set('from', from); q.set('to', to); }
    try {
      setSummary(normalise(await api<any>(`/dashboard/business-summary?${q.toString()}`)));
      setSummaryError('');
    } catch (err: any) {
      setSummary(null);
      setSummaryError(err.message ?? 'Business summary unavailable.');
    }
  }, [branches.length, selected, selectedIds, period, from, to, isManagement]);

  useEffect(() => { loadSummary(); }, [loadSummary]);

  const loadDetail = useCallback(async () => {
    if (!detailBranchId) return;
    try {
      setDash(await api<Dash>(`/dashboard/branch?branchId=${detailBranchId}`));
      setDashDenied(false);
    } catch (err: any) {
      if ((err.message ?? '').includes('not assigned')) setDashDenied(true);
      else setError(err.message);
    }
  }, [detailBranchId]);

  useEffect(() => { loadDetail(); }, [loadDetail]);

  const toggleBranch = (id: string, checked: boolean) => {
    setSelected((prev) => {
      const current = prev === 'all' ? branches.map((b) => b.id) : prev;
      const next = checked ? [...new Set([...current, id])] : current.filter((x) => x !== id);
      return next.length === branches.length ? 'all' : next;
    });
  };

  const s = summary;
  // Assets: 3 terms, 3 lines — Stock / Cash / Receivable, each Gold + Amount.
  const assetLines = s ? ([
    ['Stock', s.assets.split.stock],
    ['Cash', s.assets.split.counter],
    ['Receivable', s.assets.split.receivable],
  ] as [string, Half][]) : [];

  return (
    <div>
      <ShortcutGuide variant="view" hideGuide onEscClear={() => { setPeriod('today'); setFrom(''); setTo(''); }} />
      {error && <p className="gv-error">{error}</p>}

      {/* Compact top bar (owner, 16 Dec 2026): dates/period left,
          branches right, one row; wraps only when width runs out. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 0.75rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }} role="group" aria-label="Period">
            {PERIODS.map(([p, label]) => (
              <button
                key={p}
                type="button"
                className={period === p ? 'gv-btn' : 'gv-btn-secondary'}
                style={{ width: 'auto', padding: '0.3rem 0.55rem' }}
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
              >{label}</button>
            ))}
          </div>
          {period === 'custom' && (
            <>
              <div className="gv-field" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '0.3rem', margin: 0 }}>
                <label htmlFor="gv-dash-from" style={{ margin: 0 }}>From</label>
                <input id="gv-dash-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} style={{ width: '8.4rem', padding: '0.3rem 0.35rem' }} />
              </div>
              <div className="gv-field" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '0.3rem', margin: 0 }}>
                <label htmlFor="gv-dash-to" style={{ margin: 0 }}>To</label>
                <input id="gv-dash-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} style={{ width: '8.4rem', padding: '0.3rem 0.35rem' }} />
              </div>
            </>
          )}
        </div>

        {isManagement ? (
        <div role="group" aria-label="Branches" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem 0.9rem', alignItems: 'center', justifyContent: 'flex-end', marginLeft: 'auto' }}>
          <span className="gv-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Branches</span>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={selected === 'all'}
              onChange={(e) => setSelected(e.target.checked ? 'all' : branches[0] ? [branches[0].id] : [])}
            /> All branches
          </label>
          {branches.map((b) => (
            <label key={b.id} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={selected === 'all' || selected.includes(b.id)}
                onChange={(e) => toggleBranch(b.id, e.target.checked)}
              /> {b.name} ({b.code})
            </label>
          ))}
        </div>
        ) : isManagement === false && ownBranch ? (
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginLeft: 'auto' }}>
            <span className="gv-muted" style={{ fontSize: '0.85rem', fontWeight: 500 }}>Branch</span>
            <strong>{branchLabel(ownBranch)}</strong>
          </div>
        ) : null}
      </div>

      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}
      {isManagement && selectedIds.length === 0 && <p className="gv-muted">Select at least one branch.</p>}
      {summaryError && <p className="gv-error">{summaryError}</p>}
      {!s && !summaryError && selectedIds.length > 0 && !(period === 'custom' && (!from || !to)) && (
        <WaitState size="md" />
      )}

      {s && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(20rem, 100%), 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
          <Box
            title="Net Business Position"
            gold={fmtG(s.net.gold)}
            amount={fmtRs(s.net.amount)}
            goldSmall={<Growth value={s.net.growthGoldPct} />}
            amountSmall={<Growth value={s.net.growthAmountPct} />}
            footer={selectedIds.length > 1 && s.perBranch.length > 0 ? (
              <span className="gv-muted">
                {s.perBranch.map((b) => `${b.name}: ${fmtG(b.netGold)} · ${fmtRs(b.netAmount)}`).join('  |  ')}
              </span>
            ) : undefined}
          />
          <Box
            title="Assets"
            gold={fmtG(s.assets.gold)}
            amount={fmtRs(s.assets.amount)}
            footer={(
              <div>
                {assetLines.map(([label, line]) => (
                  <div
                    key={label}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(5.5rem, 1fr) 1fr 1fr',
                      gap: '0.5rem',
                      padding: '0.35rem 0',
                      borderTop: '1px solid var(--gv-line)',
                      alignItems: 'baseline',
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>{label}</span>
                    <span style={{ overflowWrap: 'anywhere' }}>{fmtG(line.gold)}</span>
                    <span style={{ overflowWrap: 'anywhere' }}>{fmtRs(line.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          />
          <Box
            title="Liabilities"
            gold={fmtG(s.liabilities.gold)}
            amount={fmtRs(s.liabilities.amount)}
            footer={s.liabilities.largest ? (
              <span className="gv-muted">
                Largest payable: {s.liabilities.largest.name} — {fmtG(s.liabilities.largest.gold)} · {fmtRs(s.liabilities.largest.amount)}
              </span>
            ) : undefined}
          />
        </div>
      )}

      {s && s.missingRateBranchIds.length > 0 && (
        <p className="gv-muted" style={{ marginTop: '-0.75rem', marginBottom: '1rem' }}>
          Gold rate not set for {s.missingRateBranchIds.map((id) => branches.find((b) => b.id === id)?.name ?? s.perBranch.find((b) => b.id === id)?.name ?? id).join(', ')} — Amount figures for {s.missingRateBranchIds.length === 1 ? 'that branch' : 'those branches'} exclude gold value.
        </p>
      )}
      {s && selectedIds.length > 1 && s.unallocatedPartyNet && (s.unallocatedPartyNet.gold !== 0 || s.unallocatedPartyNet.amount !== 0) && (
        <p className="gv-muted" style={{ marginTop: '-0.75rem', marginBottom: '1rem' }}>
          Unallocated party balance (not tied to a branch): {fmtG(s.unallocatedPartyNet.gold)} · {fmtRs(s.unallocatedPartyNet.amount)}
        </p>
      )}

      {dashDenied && <p className="gv-muted">The company dashboard is not assigned to your account.</p>}
      {dash && (
        <>
          <p className="gv-muted">
            {branches.find((b) => b.id === detailBranchId)?.name ?? 'Branch'} — position for {dash.date}
          </p>
          <div className="gv-grid">
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Sales today</h4>
              <p style={{ fontSize: '1.25rem', margin: 0 }}>{fmt(dash.sales)}</p>
            </div>
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Purchases today</h4>
              <p style={{ fontSize: '1.25rem', margin: 0 }}>{fmt(dash.purchases)}</p>
            </div>
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Cash in hand</h4>
              <p style={{ fontSize: '1.25rem', margin: 0 }}>{fmt(dash.cashInHand)}</p>
            </div>
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Needs attention</h4>
              <p style={{ margin: '0.25rem 0' }}>Overdue repairs: <strong>{dash.overdueRepairs}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Overdue workshop jobs: <strong>{dash.overdueWorkshop}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Overdue melting jobs: <strong>{dash.overdueMelting}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Parties with balances: <strong>{dash.partiesWithBalances}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Occasions today: <strong>{dash.occasionsToday}</strong></p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
