'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import {
  type BalanceRow, selectStyle, filterGrid, fmtGold, fmtRs, fmtPair,
  useBranches, useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Party Balances report page (split from /reports, 15 Dec 2026).
// Positive balances mean the party owes the shop (receivable).
// Summary figures are derived from the loaded balances for the
// selected role filter — same API response as the table.

type BalanceFilter = 'all' | 'receivable' | 'payable';

export default function PartyBalancesPage() {
  const { ready, granted } = useReportGrant('reports.party_balances');
  const { error, notice, fail } = useReportMessages();
  const { branches, isManagement, fixedBranchId } = useBranches(fail);
  const [role, setRole] = useState('');
  const [balances, setBalances] = useState<BalanceRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<BalanceFilter>('all');
  const [loadedRole, setLoadedRole] = useState('');

  const load = useCallback(async (r: string) => {
    setBusy(true);
    try { setBalances(await api<BalanceRow[]>(`/reports/party-balances${r ? `?role=${r}` : ''}`)); setLoadedRole(r); }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);
  useEffect(() => { if (granted) load(''); }, [granted, load]);

  const rows = balances ?? [];
  const receivable = rows.reduce(
    (a, r) => ({ gold: a.gold + Math.max(0, Number(r.gold_balance)), cash: a.cash + Math.max(0, Number(r.amount_balance)) }),
    { gold: 0, cash: 0 },
  );
  const payable = rows.reduce(
    (a, r) => ({ gold: a.gold + Math.min(0, Number(r.gold_balance)), cash: a.cash + Math.min(0, Number(r.amount_balance)) }),
    { gold: 0, cash: 0 },
  );
  const withBalance = rows.filter((r) => Number(r.gold_balance) !== 0 || Number(r.amount_balance) !== 0);
  const largestReceivable = rows.reduce<BalanceRow | null>(
    (best, r) => (Number(r.amount_balance) > 0 && (!best || Number(r.amount_balance) > Number(best.amount_balance)) ? r : best), null,
  );
  const largestPayable = rows.reduce<BalanceRow | null>(
    (best, r) => (Number(r.amount_balance) < 0 && (!best || Number(r.amount_balance) < Number(best.amount_balance)) ? r : best), null,
  );

  const shown = filter === 'receivable'
    ? rows.filter((r) => Number(r.gold_balance) > 0 || Number(r.amount_balance) > 0)
    : filter === 'payable'
      ? rows.filter((r) => Number(r.gold_balance) < 0 || Number(r.amount_balance) < 0)
      : rows;
  const totals = shown.reduce(
    (acc, r) => ({ gold: acc.gold + Number(r.gold_balance), amount: acc.amount + Number(r.amount_balance) }),
    { gold: 0, amount: 0 },
  );

  const pager = useRecordPager(shown, (r) => [
    r.name, r.mobile ?? '',
    [r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(' '),
    r.gold_balance, r.amount_balance,
  ].join(' '));

  const criteria = [
    isManagement === false && fixedBranchId ? `Branch: ${branches.find((b) => b.id === fixedBranchId)?.name ?? ''}` : 'All branches',
    loadedRole ? `Role: ${{ customer: 'Customers', vendor: 'Vendors / Suppliers', refiner: 'Refiners', bullion_dealer: 'Bullion dealers' }[loadedRole] ?? loadedRole}` : '',
    filter === 'receivable' ? 'Receivable only' : filter === 'payable' ? 'Payable only' : '',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  useReportShortcuts({ hasSearch: shown.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <p className="gv-muted" style={{ margin: '-0.5rem 0 0.5rem' }}>
        Positive balances mean the party owes the shop.
      </p>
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
            value: largestReceivable ? fmtPair(Number(largestReceivable.gold_balance), Number(largestReceivable.amount_balance)) : '—',
          },
          {
            label: largestPayable ? `Largest payable — ${largestPayable.name}` : 'Largest payable',
            value: largestPayable ? fmtPair(Math.abs(Number(largestPayable.gold_balance)), Math.abs(Number(largestPayable.amount_balance))) : '—',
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
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => load(role)}>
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
                  { header: 'Party', value: (r) => r.name },
                  { header: 'Roles', value: (r) => [r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || null },
                  { header: 'Mobile', value: (r) => r.mobile },
                  { header: 'Gold (g)', value: (r) => r.gold_balance, kind: 'gold', total: true },
                  { header: 'Cash (Rs)', value: (r) => r.amount_balance, kind: 'money', total: true },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Party</th><th>Roles</th><th>Mobile</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td className="gv-muted">
                        {[r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td>{r.mobile ?? '—'}</td>
                      <td className="gv-num">{fmtGold(r.gold_balance)}</td>
                      <td className="gv-num">{fmtRs(r.amount_balance)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={3}><strong>Total ({shown.length} parties)</strong></td>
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
