'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type StockResult, filterGrid, fmtGold, fmtQty,
  useBranches,
  useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { VaultWheel } from '@/components/vault-wheel';

// Stock Report page (split from /reports, 15 Dec 2026). Summary
// figures derive from the same /reports/stock response as the
// tables. NOTE: tagged-items-in-stock per branch is not in that
// response (qty mixes tagged and bulk), so the strip shows total
// qty instead — a tagged count needs a read-only API aggregate.

export default function StockReportPage() {
  const { ready, granted } = useReportGrant('reports.stock_report');
  const { error, notice, fail } = useReportMessages();
  const { branches, branchId, setBranchId } = useBranches(fail);
  const [stock, setStock] = useState<StockResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  const autoLoaded = useRef(false);

  const load = useCallback(async (id: string) => {
    if (!id) { fail(new Error('Choose a branch first.')); return; }
    setBusy(true);
    try { setStock(await api<StockResult>(`/reports/stock?branchId=${id}`)); }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);

  useEffect(() => {
    if (granted && branchId && !autoLoaded.current) {
      autoLoaded.current = true;
      void load(branchId);
    }
  }, [granted, branchId, load]);

  const rows = stock?.stock ?? [];
  const transit = stock?.inTransit ?? [];
  const weight = rows.reduce((a, r) => a + Number(r.weight), 0);
  const qty = rows.reduce((a, r) => a + Number(r.qty), 0);
  const transitQty = transit.reduce((a, r) => a + Number(r.qty), 0);
  const transitWeight = transit.reduce((a, r) => a + Number(r.weight), 0);

  const pager = useRecordPager(rows, (r) => r.product_name);
  const transitPager = useRecordPager(transit, (r) => r.product_name);

  useReportShortcuts({ hasSearch: rows.length > 0 || transit.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      <SummaryStrip
        loading={stock === null}
        items={[
          { label: 'Gold weight in stock', value: `${fmtGold(weight)} g` },
          { label: 'Qty in stock', value: fmtQty(qty) },
          { label: 'In transit', value: `${fmtQty(transitQty)} · ${fmtGold(transitWeight)} g`, tone: 'dispatch' },
          { label: 'Products with stock', value: rows.filter((r) => Number(r.qty) !== 0 || Number(r.weight) !== 0).length },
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
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show stock'}
            </button>
          </div>
        </div>
        {stock && rows.length === 0 && <p className="gv-muted">No stock recorded for this branch.</p>}
        {rows.length > 0 && (
          <>
            <RecordPagerBar pager={pager} noun="products" />
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.product_id}><td>{r.product_name}</td><td className="gv-num">{fmtQty(r.qty)}</td><td className="gv-num">{fmtGold(r.weight)}</td></tr>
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
            <h4 style={{ marginBottom: '0.25rem' }}>In transit (all branches)</h4>
            <RecordPagerBar pager={transitPager} noun="products" />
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
