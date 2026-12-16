'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip, type SummaryItem } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type ExpenseResult, selectStyle, badgeStyle, filterGrid,
  fmtDate, fmtGold, fmtGold4, fmtRs, fmtQty, today, monthStart, docNo, statusLabel,
  useBranches,
  useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { VaultWheel } from '@/components/vault-wheel';

// Registers report page (split from /reports, 15 Dec 2026). Same six
// registers, same endpoints and filters. Summary totals are summed
// over the loaded rows (transfers/melting/repairs load the latest
// 200, as before — totals cover those loaded rows).

type RegisterKey = 'old-gold' | 'sales' | 'transfers' | 'melting' | 'repairs' | 'expenses';
const REGISTERS: { value: RegisterKey; label: string }[] = [
  { value: 'old-gold', label: 'Old Gold Purchases' },
  { value: 'sales', label: 'Sales' },
  { value: 'transfers', label: 'Inter-Branch Transfers' },
  { value: 'melting', label: 'Melting & Refining (by refiner)' },
  { value: 'repairs', label: 'Repair Jobs' },
  { value: 'expenses', label: 'Expenses' },
];
const REPAIR_STATUSES = ['received', 'in_workshop', 'ready', 'delivered', 'cancelled'];

const sum = (rows: any[], field: string) => rows.reduce((a, r) => a + Number(r[field] ?? 0), 0);

export default function RegistersPage() {
  const { ready, granted } = useReportGrant('reports.registers');
  const { error, notice, fail } = useReportMessages();
  const { branches } = useBranches(fail);
  const [register, setRegister] = useState<RegisterKey>('old-gold');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [expenses, setExpenses] = useState<ExpenseResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  const autoLoaded = useRef(false);

  const load = useCallback(async () => {
    setBusy(true);
    setRows(null); setExpenses(null);
    try {
      if (register === 'old-gold') setRows(await api<any[]>(`/reports/old-gold-register?from=${from}&to=${to}`));
      else if (register === 'sales') setRows(await api<any[]>(`/reports/sales-register?from=${from}&to=${to}`));
      else if (register === 'transfers') setRows(await api<any[]>('/reports/transfers'));
      else if (register === 'melting') setRows(await api<any[]>('/reports/melting'));
      else if (register === 'repairs') setRows(await api<any[]>(`/reports/repairs${branchId ? `?branchId=${branchId}` : ''}`));
      else if (register === 'expenses') setExpenses(await api<ExpenseResult>(`/reports/expenses?from=${from}&to=${to}`));
    } catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [register, from, to, branchId, fail]);

  useEffect(() => {
    if (granted && !autoLoaded.current) {
      autoLoaded.current = true;
      void load();
    }
  }, [granted, load]);

  const repairRows = register === 'repairs' && rows && status
    ? rows.filter((r) => r.status === status)
    : rows;
  const loaded = register === 'expenses' ? expenses !== null : rows !== null;

  const summaryItems: SummaryItem[] = (() => {
    if (register === 'expenses') {
      const detail = expenses?.detail ?? [];
      return [
        { label: 'Entries in period', value: detail.length },
        { label: 'Total amount', value: `Rs ${fmtRs(sum(detail, 'amount'))}` },
        { label: 'Total gold', value: `${fmtGold(sum(detail, 'gold_weight'))} g` },
        { label: 'Expense types', value: expenses?.summary.length ?? 0 },
      ];
    }
    const r = (register === 'repairs' ? repairRows : rows) ?? [];
    const entries: SummaryItem = { label: 'Entries in period', value: r.length };
    if (register === 'old-gold') return [
      entries,
      { label: 'Pure weight', value: `${fmtGold4(sum(r, 'total_pure'))} g` },
      { label: 'Total', value: `Rs ${fmtRs(sum(r, 'total_amount'))}` },
      { label: 'Paid', value: `Rs ${fmtRs(sum(r, 'paid_amount'))}`, tone: 'pay' },
    ];
    if (register === 'sales') return [
      entries,
      { label: 'Total sales', value: `Rs ${fmtRs(sum(r, 'total_amount'))}` },
      { label: 'Received', value: `Rs ${fmtRs(sum(r, 'received_amount'))}`, tone: 'receive' },
      { label: 'Balance', value: `Rs ${fmtRs(sum(r, 'total_amount') - sum(r, 'received_amount'))}` },
    ];
    if (register === 'transfers') return [
      entries,
      { label: 'Sent weight', value: `${fmtGold(sum(r, 'sent_weight'))} g`, tone: 'dispatch' },
      { label: 'Received weight', value: `${fmtGold(sum(r.filter((x) => x.status === 'received'), 'received_weight'))} g`, tone: 'receive' },
      { label: 'Shortage weight', value: `${fmtGold(sum(r, 'shortage_weight'))} g`, tone: 'reject' },
    ];
    if (register === 'melting') return [
      { label: 'Refiners', value: r.length },
      { label: 'Jobs', value: sum(r, 'jobs') },
      { label: 'Issued pure', value: `${fmtGold4(sum(r, 'issued_pure'))} g` },
      { label: 'Returned pure', value: `${fmtGold4(sum(r, 'returned_pure'))} g`, tone: 'receive' },
      { label: 'Loss', value: `${fmtGold4(sum(r, 'loss'))} g`, tone: 'reject' },
    ];
    return [
      entries,
      { label: 'Overdue', value: r.filter((x) => x.is_overdue).length, tone: 'reject' },
      { label: 'Est. charges', value: `Rs ${fmtRs(sum(r, 'estimated_charges'))}` },
      { label: 'Final charges', value: `Rs ${fmtRs(sum(r, 'final_charges'))}` },
      { label: 'Paid', value: `Rs ${fmtRs(sum(r, 'paid_amount'))}`, tone: 'receive' },
    ];
  })();

  const pager = useRecordPager(rows ?? []);
  const repairPager = useRecordPager(repairRows ?? [], (r: any) => [
    docNo(r), r.customer_name ?? '', r.item_description ?? '', statusLabel(r.status), fmtDate(r.doc_date),
  ].join(' '));
  const expSummaryPager = useRecordPager(expenses?.summary ?? [], (s) => s.expense_type_name ?? '');
  const expDetailPager = useRecordPager(expenses?.detail ?? [], (r: any) => [
    docNo(r), r.expense_type_name ?? '', r.description ?? '', fmtDate(r.doc_date),
  ].join(' '));

  const hasSearch =
    (register !== 'expenses' && register !== 'repairs' && (rows?.length ?? 0) > 0) ||
    (register === 'repairs' && (repairRows?.length ?? 0) > 0) ||
    (register === 'expenses' && ((expenses?.summary.length ?? 0) > 0 || (expenses?.detail.length ?? 0) > 0));
  useReportShortcuts({ hasSearch });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      <SummaryStrip loading={!loaded} items={summaryItems} />
      <div className="gv-card" style={{ padding: '1rem' }}>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Register</label>
            <select value={register} onChange={(e) => { setRegister(e.target.value as RegisterKey); setRows(null); setExpenses(null); }} style={selectStyle}>
              {REGISTERS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          {(register === 'old-gold' || register === 'sales' || register === 'expenses') && (
            <>
              <div className="gv-field">
                <label>From</label>
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>To</label>
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </div>
            </>
          )}
          {register === 'repairs' && (
            <>
              <div className="gv-field">
                <label>Branch</label>
                <SearchSelect
                  ariaLabel="Branch"
                  placeholder="All branches"
                  emptyText="No branch found"
                  value={branchId}
                  options={branches.map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
                  onChange={setBranchId}
                  onInvalidChange={setBranchInvalid}
                />
              </div>
              <div className="gv-field">
                <label>Status</label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} style={selectStyle}>
                  <option value="">All statuses</option>
                  {REPAIR_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </div>
            </>
          )}
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (branchInvalid) { fail(new Error('Select a branch from the list.')); return; } void load(); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show register'}
            </button>
          </div>
        </div>
        {register === 'transfers' && <p className="gv-muted">Latest 200 transfers, all branches.</p>}
        {register === 'melting' && <p className="gv-muted">Loss = issued pure − returned pure − gold charges.</p>}
        {register === 'repairs' && <p className="gv-muted">Latest 200 repair jobs.</p>}

        {rows && rows.length === 0 && <p className="gv-muted">No rows for these filters.</p>}

        {register === 'old-gold' && rows && rows.length > 0 && (
          <>
            <RecordPagerBar pager={pager} noun="rows" />
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Date</th><th>Doc no.</th><th>Seller</th><th>Status</th><th className="gv-num">Pure weight (g)</th><th className="gv-num">Total (Rs)</th><th className="gv-num">Paid (Rs)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtDate(r.doc_date)}</td>
                      <td>{docNo(r)}{r.is_return ? ' (return)' : ''}<br /><span className="gv-muted">{r.branch_serial_no ?? ''}</span></td>
                      <td>{r.seller_name ?? '—'}</td>
                      <td>{statusLabel(r.status)}</td>
                      <td className="gv-num">{fmtGold4(r.total_pure)}</td>
                      <td className="gv-num">{fmtRs(r.total_amount)}</td>
                      <td className="gv-num">{fmtRs(r.paid_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {register === 'sales' && rows && rows.length > 0 && (
          <>
            <RecordPagerBar pager={pager} noun="rows" />
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Date</th><th>Doc no.</th><th>Customer</th><th>Status</th><th className="gv-num">Total (Rs)</th><th className="gv-num">Discount (Rs)</th><th className="gv-num">Received (Rs)</th><th className="gv-num">Balance (Rs)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtDate(r.doc_date)}</td>
                      <td>{docNo(r)}{r.is_return ? ' (return)' : ''}<br /><span className="gv-muted">{r.branch_serial_no ?? ''}</span></td>
                      <td>{r.customer_name ?? 'Walk-in'}</td>
                      <td>{statusLabel(r.status)}</td>
                      <td className="gv-num">{fmtRs(r.total_amount)}</td>
                      <td className="gv-num">{fmtRs(r.discount_total)}</td>
                      <td className="gv-num">{fmtRs(r.received_amount)}</td>
                      <td className="gv-num">{fmtRs(Number(r.total_amount) - Number(r.received_amount))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {register === 'transfers' && rows && rows.length > 0 && (
          <>
            <RecordPagerBar pager={pager} noun="rows" />
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Date</th><th>Doc no.</th><th>From</th><th>To</th><th>Status</th><th className="gv-num">Sent qty</th><th className="gv-num">Sent wt (g)</th><th className="gv-num">Received qty</th><th className="gv-num">Received wt (g)</th><th className="gv-num">Shortage qty</th><th className="gv-num">Shortage wt (g)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtDate(r.doc_date)}</td>
                      <td>{docNo(r)}{r.is_return ? ' (return)' : ''}</td>
                      <td>{r.from_branch_name}</td>
                      <td>{r.to_branch_name}</td>
                      <td>{statusLabel(r.status)}</td>
                      <td className="gv-num">{fmtQty(r.sent_qty)}</td>
                      <td className="gv-num">{fmtGold(r.sent_weight)}</td>
                      <td className="gv-num">{r.received_qty !== null && r.status === 'received' ? fmtQty(r.received_qty) : '—'}</td>
                      <td className="gv-num">{r.received_weight !== null && r.status === 'received' ? fmtGold(r.received_weight) : '—'}</td>
                      <td className="gv-num">{r.shortage_qty !== null && r.shortage_qty !== undefined ? fmtQty(r.shortage_qty) : '—'}</td>
                      <td className="gv-num">{r.shortage_weight !== null && r.shortage_weight !== undefined ? fmtGold(r.shortage_weight) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {register === 'melting' && rows && rows.length > 0 && (
          <>
            <RecordPagerBar pager={pager} noun="rows" />
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Refiner</th><th className="gv-num">Jobs</th><th className="gv-num">Issued pure (g)</th><th className="gv-num">Returned pure (g)</th><th className="gv-num">Charges gold (g)</th><th className="gv-num">Charges cash (Rs)</th><th className="gv-num">Loss (g)</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((r) => (
                    <tr key={r.refiner_id}>
                      <td>{r.refiner_name}</td>
                      <td className="gv-num">{Number(r.jobs)}</td>
                      <td className="gv-num">{fmtGold4(r.issued_pure)}</td>
                      <td className="gv-num">{fmtGold4(r.returned_pure)}</td>
                      <td className="gv-num">{fmtGold4(r.charges_gold)}</td>
                      <td className="gv-num">{fmtRs(r.charges_cash)}</td>
                      <td className="gv-num">{fmtGold4(r.loss)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {register === 'repairs' && repairRows && repairRows.length > 0 && (
          <>
            <RecordPagerBar pager={repairPager} noun="repair jobs" />
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Claim no.</th><th>Date</th><th>Customer</th><th>Item</th><th>Status</th><th>Promised</th><th className="gv-num">Est. charges (Rs)</th><th className="gv-num">Final charges (Rs)</th><th className="gv-num">Paid (Rs)</th></tr></thead>
                <tbody>
                  {repairPager.pageRows.map((r) => (
                    <tr key={r.id}>
                      <td>{docNo(r)}</td>
                      <td>{fmtDate(r.doc_date)}</td>
                      <td>{r.customer_name}</td>
                      <td>{r.item_description}{r.is_overdue ? <> <span style={{ ...badgeStyle, color: 'var(--gv-danger)', borderColor: 'var(--gv-danger)' }}>Overdue</span></> : null}</td>
                      <td>{statusLabel(r.status)}</td>
                      <td>{fmtDate(r.promised_date)}</td>
                      <td className="gv-num">{fmtRs(r.estimated_charges)}</td>
                      <td className="gv-num">{fmtRs(r.final_charges)}</td>
                      <td className="gv-num">{fmtRs(r.paid_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {register === 'repairs' && rows && rows.length > 0 && repairRows && repairRows.length === 0 && (
          <p className="gv-muted">No repair jobs with this status in the loaded rows.</p>
        )}

        {register === 'expenses' && expenses && (
          <>
            {expenses.summary.length > 0 && (
              <>
                <h4 style={{ marginBottom: '0.25rem' }}>By type</h4>
                <RecordPagerBar pager={expSummaryPager} noun="expense types" />
                <div className="gv-table-wrap" style={{ marginBottom: '0.75rem' }}>
                  <table className="gv-table" style={{ width: '100%' }}>
                    <thead><tr><th>Expense type</th><th className="gv-num">Count</th><th className="gv-num">Total amount (Rs)</th><th className="gv-num">Total gold (g)</th></tr></thead>
                    <tbody>
                      {expSummaryPager.pageRows.map((s, i) => (
                        <tr key={i}>
                          <td>{s.expense_type_name ?? '—'}</td>
                          <td className="gv-num">{Number(s.n)}</td>
                          <td className="gv-num">{fmtRs(s.total_amount)}</td>
                          <td className="gv-num">{fmtGold(s.total_gold)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {expenses.detail.length === 0 && <p className="gv-muted">No posted expenses in this period.</p>}
            {expenses.detail.length > 0 && (
              <>
                <h4 style={{ marginBottom: '0.25rem' }}>Detail</h4>
                <RecordPagerBar pager={expDetailPager} noun="expenses" />
                <div className="gv-table-wrap">
                  <table className="gv-table" style={{ width: '100%' }}>
                    <thead><tr><th>Date</th><th>Doc no.</th><th>Type</th><th>Description</th><th className="gv-num">Amount (Rs)</th><th className="gv-num">Gold (g)</th></tr></thead>
                    <tbody>
                      {expDetailPager.pageRows.map((r) => (
                        <tr key={r.id}>
                          <td>{fmtDate(r.doc_date)}</td>
                          <td>{docNo(r)}</td>
                          <td>{r.expense_type_name ?? '—'}</td>
                          <td>{r.description ?? '—'}</td>
                          <td className="gv-num">{fmtRs(r.amount)}</td>
                          <td className="gv-num">{fmtGold(r.gold_weight)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </ReportGate>
  );
}
