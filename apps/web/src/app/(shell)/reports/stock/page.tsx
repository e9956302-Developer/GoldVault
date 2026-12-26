'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type StockResult, type ReportCounter, filterGrid, fmtGold, fmtQty,
  useBranches,
  useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
  OwnCounterField,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { NO_BRANCH_MESSAGE } from '../shared';
import { VaultWheel } from '@/components/vault-wheel';

// Stock Report page (split from /reports, 15 Dec 2026). Summary
// figures derive from the same /reports/stock response as the
// tables. NOTE: tagged-items-in-stock per branch is not in that
// response (qty mixes tagged and bulk), so the strip shows total
// qty instead — a tagged count needs a read-only API aggregate.

export default function StockReportPage() {
  const { ready, granted } = useReportGrant('reports.stock_report');
  const { error, notice, fail } = useReportMessages();
  const { branches, branchId, setBranchId, isManagement, noBranch, assignedCounter, plainCounter } = useBranches(fail);
  const [stock, setStock] = useState<StockResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  // Counter filter (Lane D): qty/weight switch to the selected
  // counter; branch total + breakdown stay visible/exported.
  // Plain employee (bound to one counter): selector hidden, own
  // counter auto-loaded, name read-only. Manager/Owner keep it.
  const [counters, setCounters] = useState<ReportCounter[]>([]);
  const [counterId, setCounterId] = useState('');
  const [counterInvalid, setCounterInvalid] = useState(false);
  useEffect(() => {
    if (!granted || !branchId) return;
    api<ReportCounter[]>(`/reports/counters?branchId=${encodeURIComponent(branchId)}`)
      .then(setCounters).catch(() => setCounters([]));
  }, [granted, branchId]);
  const breakdownText = (r: StockResult['stock'][number]) => (r.counter_breakdown ?? [])
    .filter((c) => Number(c.qty) !== 0 || Number(c.weight) !== 0)
    .map((c) => `${c.counter_name ?? 'Unassigned'}: ${fmtQty(c.qty)} / ${fmtGold(c.weight)} g`)
    .join(' · ');
  const autoLoaded = useRef(false);

  const load = useCallback(async (id: string, cId = '') => {
    if (!id) { fail(new Error(NO_BRANCH_MESSAGE)); return; }
    setBusy(true);
    try { setStock(await api<StockResult>(`/reports/stock?branchId=${id}${cId ? `&counterId=${encodeURIComponent(cId)}` : ''}`)); }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);

  useEffect(() => {
    if (granted && branchId && !autoLoaded.current) {
      autoLoaded.current = true;
      // branchId and the counter binding resolve together in
      // useBranches, so a bound plain employee auto-loads their
      // own counter's stock, never the branch total first.
      const ownId = plainCounter && assignedCounter
        && (!assignedCounter.branchId || assignedCounter.branchId === branchId)
        ? assignedCounter.id : '';
      if (ownId) setCounterId(ownId);
      void load(branchId, ownId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [granted, branchId, load]);

  const rows = stock?.stock ?? [];
  const transit = stock?.inTransit ?? [];
  const pager = useRecordPager(rows, (r) => `${r.product_name} ${breakdownText(r)}`);
  const transitPager = useRecordPager(transit, (r) => r.product_name);
  // Filtered totals (owner, 24 Dec 2026): strip sums only the rows
  // matching each list's search.
  const weight = pager.filteredRows.reduce((a, r) => a + Number(r.weight), 0);
  const qty = pager.filteredRows.reduce((a, r) => a + Number(r.qty), 0);
  const transitQty = transitPager.filteredRows.reduce((a, r) => a + Number(r.qty), 0);
  const transitWeight = transitPager.filteredRows.reduce((a, r) => a + Number(r.weight), 0);
  const loadedBranch = branches.find((b) => b.id === stock?.branchId);
  const criteria = [
    loadedBranch ? `Branch: ${loadedBranch.code ? `${loadedBranch.code} - ${loadedBranch.name}` : loadedBranch.name}` : '',
    stock?.counterId
      ? `Counter: ${counters.find((c) => c.id === stock.counterId)?.name || assignedCounter?.name || ''}`
      : plainCounter ? 'No counter assigned' : 'All counters (branch total)',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;
  const transitCriteria = [
    'All branches',
    transitPager.query.trim() ? `Search: "${transitPager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ');
  const stockColumns = [
    { header: 'Product', value: (r: StockResult['stock'][number]) => r.product_name },
    { header: 'Qty', value: (r: StockResult['stock'][number]) => r.qty, kind: 'decimal' as const, total: true },
    { header: 'Weight (g)', value: (r: StockResult['stock'][number]) => r.weight, kind: 'gold' as const, total: true },
    { header: 'Counter breakdown', value: (r: StockResult['stock'][number]) => breakdownText(r) || null, width: 44 },
  ];

  useReportShortcuts({ hasSearch: rows.length > 0 || transit.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}
      <SummaryStrip
        loading={stock === null}
        items={[
          { label: 'Gold weight in stock', value: `${fmtGold(weight)} g` },
          { label: 'Qty in stock', value: fmtQty(qty) },
          { label: 'In transit', value: `${fmtQty(transitQty)} · ${fmtGold(transitWeight)} g`, tone: 'dispatch' },
          { label: 'Products with stock', value: pager.filteredRows.filter((r) => Number(r.qty) !== 0 || Number(r.weight) !== 0).length },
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
                onChange={(id) => { setBranchId(id); setCounterId(''); }}
                onInvalidChange={setBranchInvalid}
              />
            </div>
          )}
          {plainCounter ? (
            <OwnCounterField assignedCounter={assignedCounter} counters={counters} />
          ) : (
            <div className="gv-field">
              <label>Counter</label>
              <SearchSelect
                ariaLabel="Counter"
                placeholder="All counters (branch total)"
                emptyText="No counter in this branch"
                value={counterId}
                options={counters.map((c) => ({ id: c.id, label: c.name, searchText: c.name }))}
                onChange={setCounterId}
                onInvalidChange={setCounterInvalid}
              />
            </div>
          )}
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (branchInvalid) { fail(new Error('Select a branch from the list.')); return; } if (!plainCounter && counterInvalid) { fail(new Error('Select a counter from the list.')); return; } void load(branchId, plainCounter ? (assignedCounter?.id ?? '') : counterId); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show stock'}
            </button>
          </div>
        </div>
        {stock && rows.length === 0 && <p className="gv-muted">No stock recorded for this branch.</p>}
        {rows.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="products" />
              </div>
              <ListExportButtons
                title="Stock Report"
                pageKey="reports.stock_report"
                rows={pager.filteredRows}
                criteria={criteria}
                columns={stockColumns}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Product</th><th className="gv-num">{stock?.counterId ? 'Counter qty' : 'Qty'}</th><th className="gv-num">{stock?.counterId ? 'Counter weight (g)' : 'Weight (g)'}</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.product_id}><td>{r.product_name}{breakdownText(r) && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{breakdownText(r)}</div>}</td><td className="gv-num">{fmtQty(r.qty)}{stock?.counterId && r.branch_qty !== undefined ? <div className="gv-muted" style={{ fontSize: '0.82rem' }}>Branch {fmtQty(r.branch_qty)}</div> : null}</td><td className="gv-num">{fmtGold(r.weight)}{stock?.counterId && r.branch_weight !== undefined ? <div className="gv-muted" style={{ fontSize: '0.82rem' }}>Branch {fmtGold(r.branch_weight)}</div> : null}</td></tr>
                  ))}
                  <tr>
                    <td><strong>Total</strong></td>
                    <td className="gv-num"><strong>{fmtQty(qty)}</strong></td>
                    <td className="gv-num"><strong>{fmtGold(weight)}</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}
        {transit.length > 0 && (
          <>
            <h4 style={{ margin: '0.5rem 0 0.25rem' }}>In transit (all branches)</h4>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={transitPager} noun="products" />
              </div>
              <ListExportButtons
                title="Stock Report — In Transit (All Branches)"
                pageKey="reports.stock_report"
                rows={transitPager.filteredRows}
                criteria={transitCriteria}
                columns={stockColumns}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
                <tbody>
                  {transitPager.pageRows.map((r) => (
                    <tr key={r.product_id}><td>{r.product_name}</td><td className="gv-num">{fmtQty(r.qty)}</td><td className="gv-num">{fmtGold(r.weight)}</td></tr>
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
