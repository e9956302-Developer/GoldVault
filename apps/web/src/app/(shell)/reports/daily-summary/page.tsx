'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type DailyResult, filterGrid, fmtDate, fmtGold, fmtRs, today,
  useBranches,
  useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { NO_BRANCH_MESSAGE } from '../shared';
import { VaultWheel } from '@/components/vault-wheel';

// Daily Summary report page (split from /reports, 15 Dec 2026).
// The API returns per-family NET gold/amount deltas, so Gold/Cash
// in/out below are the positive/negative family nets summed — true
// gross in/out would need a read-only API aggregate.

export default function DailySummaryPage() {
  const { ready, granted } = useReportGrant('reports.daily_summary');
  const { error, notice, fail } = useReportMessages();
  const { branches, branchId, setBranchId, isManagement, noBranch } = useBranches(fail);
  const [date, setDate] = useState(today());
  const [daily, setDaily] = useState<DailyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  const autoLoaded = useRef(false);

  const load = useCallback(async (id: string, d: string) => {
    if (!id) { fail(new Error(NO_BRANCH_MESSAGE)); return; }
    setBusy(true);
    try { setDaily(await api<DailyResult>(`/reports/daily?branchId=${id}&date=${d}`)); }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);

  useEffect(() => {
    if (granted && branchId && !autoLoaded.current) {
      autoLoaded.current = true;
      void load(branchId, today());
    }
  }, [granted, branchId, load]);

  const families = daily?.families ?? [];
  const pager = useRecordPager(families, (f) => f.family);
  // Filtered totals (owner, 24 Dec 2026): strip sums only families
  // matching the search.
  const documents = pager.filteredRows.reduce((a, f) => a + Number(f.n), 0);
  const goldIn = pager.filteredRows.reduce((a, f) => a + Math.max(0, Number(f.gold_delta ?? 0)), 0);
  const goldOut = pager.filteredRows.reduce((a, f) => a + Math.min(0, Number(f.gold_delta ?? 0)), 0);
  const cashIn = pager.filteredRows.reduce((a, f) => a + Math.max(0, Number(f.amount_delta ?? 0)), 0);
  const cashOut = pager.filteredRows.reduce((a, f) => a + Math.min(0, Number(f.amount_delta ?? 0)), 0);
  const loadedBranch = branches.find((b) => b.id === daily?.branchId);
  const criteria = [
    loadedBranch ? `Branch: ${loadedBranch.code ? `${loadedBranch.code} - ${loadedBranch.name}` : loadedBranch.name}` : '',
    daily ? `Date: ${fmtDate(daily.date)}` : '',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  useReportShortcuts({ hasSearch: families.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}
      <SummaryStrip
        loading={daily === null}
        items={[
          { label: 'Documents', value: documents },
          { label: 'Gold in', value: `${fmtGold(goldIn)} g`, tone: 'receive' },
          { label: 'Gold out', value: `${fmtGold(Math.abs(goldOut))} g`, tone: 'pay' },
          { label: 'Cash in', value: `Rs ${fmtRs(cashIn)}`, tone: 'receive' },
          { label: 'Cash out', value: `Rs ${fmtRs(Math.abs(cashOut))}`, tone: 'pay' },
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
          <div className="gv-field">
            <label>Date</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (branchInvalid) { fail(new Error('Select a branch from the list.')); return; } void load(branchId, date); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show day'}
            </button>
          </div>
        </div>
        {daily && families.length === 0 && <p className="gv-muted">Nothing was posted at this branch on {fmtDate(daily.date)}.</p>}
        {families.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="families" />
              </div>
              <ListExportButtons
                title="Daily Summary"
                pageKey="reports.daily_summary"
                rows={pager.filteredRows}
                criteria={criteria}
                columns={[
                  { header: 'Family', value: (f) => f.family },
                  { header: 'Documents', value: (f) => f.n, kind: 'count', total: true },
                  { header: 'Gold \u0394 (g)', value: (f) => f.gold_delta ?? null, kind: 'gold', total: true },
                  { header: 'Amount \u0394 (Rs)', value: (f) => f.amount_delta ?? null, kind: 'money', total: true },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Family</th><th className="gv-num">Documents</th><th className="gv-num">Gold Δ (g)</th><th className="gv-num">Amount Δ (Rs)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((f) => (
                    <tr key={f.family}>
                      <td>{f.family}</td>
                      <td className="gv-num">{Number(f.n)}</td>
                      <td className="gv-num">{f.gold_delta !== undefined ? fmtGold(f.gold_delta) : '—'}</td>
                      <td className="gv-num">{f.amount_delta !== undefined ? fmtRs(f.amount_delta) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </ReportGate>
  );
}
