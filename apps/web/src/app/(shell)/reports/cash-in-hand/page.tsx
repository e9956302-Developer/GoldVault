'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type CashResult, filterGrid, fmtDateTime, fmtGold, fmtRs,
  useBranches,
  useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { NO_BRANCH_MESSAGE } from '../shared';
import { VaultWheel } from '@/components/vault-wheel';

// Cash in Hand report page (split from /reports, 15 Dec 2026).
// Summary figures come from the same /reports/cash-in-hand response
// (branch totals + open counter sessions).

export default function CashInHandPage() {
  const { ready, granted } = useReportGrant('reports.cash_in_hand');
  const { error, notice, fail } = useReportMessages();
  const { branches, branchId, setBranchId, isManagement, noBranch } = useBranches(fail);
  const [cash, setCash] = useState<CashResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  const autoLoaded = useRef(false);

  const load = useCallback(async (id: string) => {
    if (!id) { fail(new Error(NO_BRANCH_MESSAGE)); return; }
    setBusy(true);
    try { setCash(await api<CashResult>(`/reports/cash-in-hand?branchId=${id}`)); }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);

  useEffect(() => {
    if (granted && branchId && !autoLoaded.current) {
      autoLoaded.current = true;
      void load(branchId);
    }
  }, [granted, branchId, load]);

  const counters = cash?.counters ?? [];
  const pager = useRecordPager(counters, (c) => c.counter_name);
  // Filtered totals (owner, 24 Dec 2026): searching counters narrows
  // the strip and footer totals to the matching counters only.
  const filteredCash = pager.filteredRows.reduce((a, c) => a + Number(c.expected_cash), 0);
  const filteredGold = pager.filteredRows.reduce((a, c) => a + Number(c.expected_gold), 0);
  const largest = pager.filteredRows.reduce<CashResult['counters'][number] | null>(
    (best, c) => (!best || Number(c.expected_cash) > Number(best.expected_cash) ? c : best), null,
  );
  const loadedBranch = branches.find((b) => b.id === cash?.branchId);
  const criteria = [
    loadedBranch ? `Branch: ${loadedBranch.code ? `${loadedBranch.code} - ${loadedBranch.name}` : loadedBranch.name}` : '',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  useReportShortcuts({ hasSearch: counters.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}
      <SummaryStrip
        loading={cash === null}
        items={[
          { label: 'Total cash (all counters)', value: cash ? `Rs ${fmtRs(filteredCash)}` : '—' },
          { label: 'Total gold', value: cash ? `${fmtGold(filteredGold)} g` : '—' },
          { label: 'Counters open', value: pager.filteredRows.length },
          {
            label: largest ? `Largest counter — ${largest.counter_name}` : 'Largest counter balance',
            value: largest ? `Rs ${fmtRs(largest.expected_cash)}` : '—',
          },
        ]}
      />
      <div className="gv-card" style={{ padding: '0.75rem 1rem' }}>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.5rem' }}>
          {isManagement && (
            <div className="gv-field">
              <label>Branch</label>
              <SearchSelect
                ariaLabel="Branch"
                placeholder="Choose a branch…"
                emptyText="No branch found"
                value={branchId}
                options={branches.map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
                onChange={setBranchId}
                onInvalidChange={setBranchInvalid}
              />
            </div>
          )}
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (branchInvalid) { fail(new Error('Select a branch from the list.')); return; } void load(branchId); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show cash in hand'}
            </button>
          </div>
        </div>
        {cash && counters.length === 0 && <p className="gv-muted">No counter session is open at this branch.</p>}
        {counters.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="counters" />
              </div>
              <ListExportButtons
                title="Cash in Hand"
                pageKey="reports.cash_in_hand"
                rows={pager.filteredRows}
                criteria={criteria}
                columns={[
                  { header: 'Counter', value: (c) => c.counter_name },
                  { header: 'Opened', value: (c) => c.opened_at, kind: 'date' },
                  { header: 'Opening gold (g)', value: (c) => c.opening_gold, kind: 'gold', total: true },
                  { header: 'Opening cash (Rs)', value: (c) => c.opening_cash, kind: 'money', total: true },
                  { header: 'Movements gold (g)', value: (c) => c.movements_gold, kind: 'gold', total: true },
                  { header: 'Movements cash (Rs)', value: (c) => c.movements_cash, kind: 'money', total: true },
                  { header: 'Expected gold (g)', value: (c) => c.expected_gold, kind: 'gold', total: true },
                  { header: 'Expected cash (Rs)', value: (c) => c.expected_cash, kind: 'money', total: true },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Counter</th><th>Opened</th><th className="gv-num">Opening gold (g)</th><th className="gv-num">Opening cash (Rs)</th><th className="gv-num">Movements gold (g)</th><th className="gv-num">Movements cash (Rs)</th><th className="gv-num">Expected gold (g)</th><th className="gv-num">Expected cash (Rs)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((c) => (
                    <tr key={c.session_id}>
                      <td>{c.counter_name}</td>
                      <td>{fmtDateTime(c.opened_at)}</td>
                      <td className="gv-num">{fmtGold(c.opening_gold)}</td>
                      <td className="gv-num">{fmtRs(c.opening_cash)}</td>
                      <td className="gv-num">{fmtGold(c.movements_gold)}</td>
                      <td className="gv-num">{fmtRs(c.movements_cash)}</td>
                      <td className="gv-num">{fmtGold(c.expected_gold)}</td>
                      <td className="gv-num">{fmtRs(c.expected_cash)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={6}><strong>Branch total expected</strong></td>
                    <td className="gv-num"><strong>{fmtGold(filteredGold)}</strong></td>
                    <td className="gv-num"><strong>{fmtRs(filteredCash)}</strong></td>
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
