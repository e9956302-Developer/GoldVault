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
import { VaultWheel } from '@/components/vault-wheel';

// Cash in Hand report page (split from /reports, 15 Dec 2026).
// Summary figures come from the same /reports/cash-in-hand response
// (branch totals + open counter sessions).

export default function CashInHandPage() {
  const { ready, granted } = useReportGrant('reports.cash_in_hand');
  const { error, notice, fail } = useReportMessages();
  const { branches, branchId, setBranchId } = useBranches(fail);
  const [cash, setCash] = useState<CashResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  const autoLoaded = useRef(false);

  const load = useCallback(async (id: string) => {
    if (!id) { fail(new Error('Choose a branch first.')); return; }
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
  const largest = counters.reduce<CashResult['counters'][number] | null>(
    (best, c) => (!best || Number(c.expected_cash) > Number(best.expected_cash) ? c : best), null,
  );

  const pager = useRecordPager(counters, (c) => c.counter_name);

  useReportShortcuts({ hasSearch: counters.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      <SummaryStrip
        loading={cash === null}
        items={[
          { label: 'Total cash (all counters)', value: cash ? `Rs ${fmtRs(cash.totals.expectedCash)}` : '—' },
          { label: 'Total gold', value: cash ? `${fmtGold(cash.totals.expectedGold)} g` : '—' },
          { label: 'Counters open', value: counters.length },
          {
            label: largest ? `Largest counter — ${largest.counter_name}` : 'Largest counter balance',
            value: largest ? `Rs ${fmtRs(largest.expected_cash)}` : '—',
          },
        ]}
      />
      <div className="gv-card" style={{ padding: '1rem' }}>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.75rem' }}>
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
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (branchInvalid) { fail(new Error('Select a branch from the list.')); return; } void load(branchId); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show cash in hand'}
            </button>
          </div>
        </div>
        {cash && counters.length === 0 && <p className="gv-muted">No counter session is open at this branch.</p>}
        {counters.length > 0 && (
          <>
            <RecordPagerBar pager={pager} noun="counters" />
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
                    <td className="gv-num"><strong>{fmtGold(cash?.totals.expectedGold)}</strong></td>
                    <td className="gv-num"><strong>{fmtRs(cash?.totals.expectedCash)}</strong></td>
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
