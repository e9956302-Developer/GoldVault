'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import {
  type BalanceRow, type ReportCounter, selectStyle, filterGrid, fmtGold, fmtRs, fmtPair,
  useBranches, useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
  OwnCounterField,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SearchSelect } from '@/components/search-select';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Party Balances report page (split from /reports, 15 Dec 2026).
// Positive balances mean the party owes the shop (receivable).
// Summary figures are derived from the loaded balances for the
// selected role filter — same API response as the table.

type BalanceFilter = 'all' | 'receivable' | 'payable';

export default function PartyBalancesPage() {
  const { ready, granted } = useReportGrant('reports.party_balances');
  const { error, notice, fail } = useReportMessages();
  const { branches, isManagement, fixedBranchId, assignedCounter, plainCounter, meResolved } = useBranches(fail);
  const [role, setRole] = useState('');
  const [balances, setBalances] = useState<BalanceRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<BalanceFilter>('all');
  const [loadedRole, setLoadedRole] = useState('');
  // Counter filter (Lane D): figures switch to the selected
  // counter's balance; overall stays in the breakdown/export.
  // Plain employee (bound to one counter): selector hidden, own
  // counter auto-loaded, name read-only. Manager/Owner keep it.
  const [counters, setCounters] = useState<ReportCounter[]>([]);
  const [counterId, setCounterId] = useState('');
  const [loadedCounterId, setLoadedCounterId] = useState('');
  const [counterInvalid, setCounterInvalid] = useState(false);
  useEffect(() => {
    if (!granted) return;
    api<ReportCounter[]>('/reports/counters').then(setCounters).catch(() => setCounters([]));
  }, [granted]);
  const goldOf = (r: BalanceRow) => loadedCounterId ? Number(r.counter_gold_balance ?? 0) : Number(r.gold_balance);
  const amountOf = (r: BalanceRow) => loadedCounterId ? Number(r.counter_amount_balance ?? 0) : Number(r.amount_balance);
  const breakdownText = (r: BalanceRow) => (r.counters ?? [])
    .filter((c) => Number(c.gold_balance) !== 0 || Number(c.amount_balance) !== 0)
    .map((c) => `${c.counter_name ?? 'Unassigned'}${c.branch_name ? ` (${c.branch_name})` : ''}: ${fmtGold(c.gold_balance)} g / Rs ${fmtRs(c.amount_balance)}`)
    .join(' · ');

  const load = useCallback(async (r: string, cId = '') => {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (r) qs.set('role', r);
      if (cId) qs.set('counterId', cId);
      setBalances(await api<BalanceRow[]>(`/reports/party-balances${qs.toString() ? `?${qs.toString()}` : ''}`));
      setLoadedRole(r); setLoadedCounterId(cId);
    }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);
  // Auto-load once the counter binding is known, so a bound plain
  // employee lands on their own counter's figures, never overall.
  useEffect(() => {
    if (!granted || !meResolved) return;
    const ownId = plainCounter && assignedCounter ? assignedCounter.id : '';
    if (ownId) setCounterId(ownId);
    load('', ownId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granted, meResolved, load]);

  const rows = balances ?? [];
  // Filtered totals (owner, 24 Dec 2026): searching narrows every
  // total below to the matching parties only — the strip sums the
  // search-filtered set, the table footer the role+search set.
  const partyText = (r: BalanceRow) => [
    r.party_code ?? '', (r.party_code ?? '').replace(/^P-0*/i, ''), r.name, r.mobile ?? '',
    [r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(' '),
    goldOf(r), amountOf(r), breakdownText(r),
  ].join(' ');
  const shown = filter === 'receivable'
    ? rows.filter((r) => goldOf(r) > 0 || amountOf(r) > 0)
    : filter === 'payable'
      ? rows.filter((r) => goldOf(r) < 0 || amountOf(r) < 0)
      : rows;
  const pager = useRecordPager(shown, partyText);
  const searched = pager.query.trim()
    ? rows.filter((r) => partyText(r).toLowerCase().includes(pager.query.trim().toLowerCase()))
    : rows;
  const receivable = searched.reduce(
    (a, r) => ({ gold: a.gold + Math.max(0, goldOf(r)), cash: a.cash + Math.max(0, amountOf(r)) }),
    { gold: 0, cash: 0 },
  );
  const payable = searched.reduce(
    (a, r) => ({ gold: a.gold + Math.min(0, goldOf(r)), cash: a.cash + Math.min(0, amountOf(r)) }),
    { gold: 0, cash: 0 },
  );
  const withBalance = searched.filter((r) => goldOf(r) !== 0 || amountOf(r) !== 0);
  const largestReceivable = searched.reduce<BalanceRow | null>(
    (best, r) => (amountOf(r) > 0 && (!best || amountOf(r) > amountOf(best)) ? r : best), null,
  );
  const largestPayable = searched.reduce<BalanceRow | null>(
    (best, r) => (amountOf(r) < 0 && (!best || amountOf(r) < amountOf(best)) ? r : best), null,
  );
  const totals = pager.filteredRows.reduce(
    (acc, r) => ({ gold: acc.gold + goldOf(r), amount: acc.amount + amountOf(r) }),
    { gold: 0, amount: 0 },
  );

  const criteria = [
    isManagement === false && fixedBranchId ? `Branch: ${branches.find((b) => b.id === fixedBranchId)?.name ?? ''}` : 'All branches',
    loadedRole ? `Role: ${{ customer: 'Customers', vendor: 'Vendors / Suppliers', refiner: 'Refiners', bullion_dealer: 'Bullion dealers' }[loadedRole] ?? loadedRole}` : '',
    loadedCounterId
      ? `Counter: ${counters.find((c) => c.id === loadedCounterId)?.name || assignedCounter?.name || ''}`
      : plainCounter ? 'No counter assigned' : 'All counters (overall)',
    filter === 'receivable' ? 'Receivable only' : filter === 'payable' ? 'Payable only' : '',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  useReportShortcuts({ hasSearch: shown.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      <SummaryStrip
        loading={balances === null}
        items={[
          {
            label: 'Total Receivable', value: fmtPair(receivable.gold, receivable.cash), tone: 'receive',
            onClick: () => setFilter(filter === 'receivable' ? 'all' : 'receivable'), active: filter === 'receivable',
          },
          {
            label: 'Total Payable', value: fmtPair(Math.abs(payable.gold), Math.abs(payable.cash)), tone: 'pay',
            onClick: () => setFilter(filter === 'payable' ? 'all' : 'payable'), active: filter === 'payable',
          },
          {
            label: 'Parties with balance', value: withBalance.length,
            onClick: () => setFilter('all'), active: filter === 'all',
          },
          {
            label: largestReceivable ? `Largest receivable — ${largestReceivable.name}` : 'Largest receivable',
            value: largestReceivable ? fmtPair(goldOf(largestReceivable), amountOf(largestReceivable)) : '—',
          },
          {
            label: largestPayable ? `Largest payable — ${largestPayable.name}` : 'Largest payable',
            value: largestPayable ? fmtPair(Math.abs(goldOf(largestPayable)), Math.abs(amountOf(largestPayable))) : '—',
          },
        ]}
      />
      <div className="gv-card" style={{ padding: '0.75rem 1rem' }}>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.5rem' }}>
          <div className="gv-field">
            <label>Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value)} style={selectStyle}>
              <option value="">All parties</option>
              <option value="customer">Customers</option>
              <option value="vendor">Vendors / Suppliers</option>
              <option value="refiner">Refiners</option>
              <option value="bullion_dealer">Bullion dealers</option>
            </select>
          </div>
          {plainCounter ? (
            <OwnCounterField assignedCounter={assignedCounter} counters={counters} />
          ) : (
            <div className="gv-field">
              <label>Counter</label>
              <SearchSelect
                ariaLabel="Counter"
                placeholder="All counters (overall)"
                emptyText="No counter found"
                value={counterId}
                options={counters.map((c) => ({ id: c.id, label: `${c.name} (${c.branch_name})`, searchText: `${c.name} ${c.branch_name}` }))}
                onChange={setCounterId}
                onInvalidChange={setCounterInvalid}
              />
            </div>
          )}
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (!plainCounter && counterInvalid) { fail(new Error('Select a counter from the list.')); return; } load(role, plainCounter ? (assignedCounter?.id ?? '') : counterId); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show balances'}
            </button>
          </div>
        </div>
        {!balances && <WaitState size="md" />}
        {balances && balances.length === 0 && <p className="gv-muted">No parties match this filter.</p>}
        {balances && balances.length > 0 && shown.length === 0 && <p className="gv-muted">No parties match this filter.</p>}
        {shown.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="parties" />
              </div>
              <ListExportButtons
                title="Party Balances"
                pageKey="reports.party_balances"
                rows={pager.filteredRows}
                criteria={criteria}
                columns={[
                  { header: 'Party ID', value: (r) => r.party_code },
                  { header: 'Party', value: (r) => r.name },
                  { header: 'Roles', value: (r) => [r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || null },
                  { header: 'Mobile', value: (r) => r.mobile },
                  { header: loadedCounterId ? 'Counter gold (g)' : 'Gold (g)', value: (r) => goldOf(r), kind: 'gold', total: true },
                  { header: loadedCounterId ? 'Counter cash (Rs)' : 'Cash (Rs)', value: (r) => amountOf(r), kind: 'money', total: true },
                  ...(loadedCounterId ? [
                    { header: 'Overall gold (g)', value: (r: BalanceRow) => r.gold_balance, kind: 'gold' as const },
                    { header: 'Overall cash (Rs)', value: (r: BalanceRow) => r.amount_balance, kind: 'money' as const },
                  ] : []),
                  { header: 'Counter breakdown', value: (r) => breakdownText(r) || null, width: 48 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Party ID</th><th>Party</th><th>Roles</th><th>Mobile</th><th className="gv-num">{loadedCounterId ? 'Counter gold (g)' : 'Gold (g)'}</th><th className="gv-num">{loadedCounterId ? 'Counter cash (Rs)' : 'Cash (Rs)'}</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.party_code ?? '—'}</td>
                      <td>{r.name}{breakdownText(r) && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{breakdownText(r)}</div>}</td>
                      <td className="gv-muted">
                        {[r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td>{r.mobile ?? '—'}</td>
                      <td className="gv-num">{fmtGold(goldOf(r))}{loadedCounterId ? <div className="gv-muted" style={{ fontSize: '0.82rem' }}>Overall {fmtGold(r.gold_balance)}</div> : null}</td>
                      <td className="gv-num">{fmtRs(amountOf(r))}{loadedCounterId ? <div className="gv-muted" style={{ fontSize: '0.82rem' }}>Overall {fmtRs(r.amount_balance)}</div> : null}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={4}><strong>Total ({pager.filteredRows.length} parties)</strong></td>
                    <td className="gv-num"><strong>{fmtGold(totals.gold)}</strong></td>
                    <td className="gv-num"><strong>{fmtRs(totals.amount)}</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </ReportGate>
  );
}
