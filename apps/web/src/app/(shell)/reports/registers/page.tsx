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
import { ListExportButtons } from '@/components/list-export-buttons';
import { VaultWheel } from '@/components/vault-wheel';
import { NO_BRANCH_MESSAGE } from '../shared';

// Registers report page (split from /reports, 15 Dec 2026). Same six
// registers, same endpoints and filters. Summary totals sum the
// search-filtered loaded rows (transfers/melting/repairs load the
// latest 200, as before — totals cover those loaded rows).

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
const docValue = (r: any) => `${docNo(r)}${r.is_return ? ' (return)' : ''}${r.branch_serial_no ? ` / ${r.branch_serial_no}` : ''}`;

export default function RegistersPage() {
  const { ready, granted } = useReportGrant('reports.registers');
  const { error, notice, fail } = useReportMessages();
  const { branches, isManagement, fixedBranchId, noBranch } = useBranches(fail);
  const [register, setRegister] = useState<RegisterKey>('old-gold');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [expenses, setExpenses] = useState<ExpenseResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [branchInvalid, setBranchInvalid] = useState(false);
  const [loadedFilters, setLoadedFilters] = useState<{ register: RegisterKey; from: string; to: string; branchId: string } | null>(null);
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
      setLoadedFilters({ register, from, to, branchId });
    } catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [register, from, to, branchId, fail]);

  // Single-branch employee: the repairs register is fixed to the own branch.
  useEffect(() => {
    if (fixedBranchId) setBranchId((v) => v || fixedBranchId);
  }, [fixedBranchId]);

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

  const pager = useRecordPager(rows ?? []);
  const repairPager = useRecordPager(repairRows ?? [], (r: any) => [
    docNo(r), r.customer_name ?? '', r.item_description ?? '', statusLabel(r.status), fmtDate(r.doc_date),
  ].join(' '));
  const expSummaryPager = useRecordPager(expenses?.summary ?? [], (s) => s.expense_type_name ?? '');
  const expDetailPager = useRecordPager(expenses?.detail ?? [], (r: any) => [
    docNo(r), r.expense_type_name ?? '', r.description ?? '', fmtDate(r.doc_date),
  ].join(' '));

  // Filtered totals (owner, 24 Dec 2026): summary sums only records
  // matching the active register's search (and status, for repairs).
  const summaryItems: SummaryItem[] = (() => {
    if (register === 'expenses') {
      const detail = expDetailPager.filteredRows;
      return [
        { label: 'Entries in period', value: detail.length },
        { label: 'Total amount', value: `Rs ${fmtRs(sum(detail, 'amount'))}` },
        { label: 'Total gold', value: `${fmtGold(sum(detail, 'gold_weight'))} g` },
        { label: 'Expense types', value: expSummaryPager.filteredRows.length },
      ];
    }
    const r = register === 'repairs' ? repairPager.filteredRows : pager.filteredRows;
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

  const hasSearch =
    (register !== 'expenses' && register !== 'repairs' && (rows?.length ?? 0) > 0) ||
    (register === 'repairs' && (repairRows?.length ?? 0) > 0) ||
    (register === 'expenses' && ((expenses?.summary.length ?? 0) > 0 || (expenses?.detail.length ?? 0) > 0));
  const loadedBranch = branches.find((b) => b.id === loadedFilters?.branchId);
  const criteriaFor = (query: string) => [
    `Register: ${REGISTERS.find((r) => r.value === (loadedFilters?.register ?? register))?.label ?? register}`,
    loadedFilters && (loadedFilters.register === 'old-gold' || loadedFilters.register === 'sales' || loadedFilters.register === 'expenses')
      ? `From: ${fmtDate(loadedFilters.from)}` : '',
    loadedFilters && (loadedFilters.register === 'old-gold' || loadedFilters.register === 'sales' || loadedFilters.register === 'expenses')
      ? `To: ${fmtDate(loadedFilters.to)}` : '',
    loadedBranch && (loadedFilters?.register === 'repairs' || isManagement === false)
      ? `Branch: ${loadedBranch.code ? `${loadedBranch.code} - ${loadedBranch.name}` : loadedBranch.name}`
      : isManagement === false && fixedBranchId
        ? `Branch: ${branches.find((b) => b.id === fixedBranchId)?.name ?? ''}`
        : 'All branches',
    loadedFilters?.register === 'repairs' && status ? `Status: ${statusLabel(status)}` : '',
    query.trim() ? `Search: "${query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  useReportShortcuts({ hasSearch });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}
      <SummaryStrip loading={!loaded} items={summaryItems} />
      <div className="gv-card" style={{ padding: '0.75rem 1rem' }}>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.5rem' }}>
          <div className="gv-field">
            <label>Register</label>
            <SearchSelect
              ariaLabel="Register"
              emptyText="No register found"
              allowClear={false}
              value={register}
              options={REGISTERS.map((r) => ({ id: r.value, label: r.label, searchText: r.label }))}
              onChange={(id) => { setRegister(id as RegisterKey); setRows(null); setExpenses(null); }}
            />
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
              {isManagement && (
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
              )}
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
        {register === 'transfers' && isManagement && <p className="gv-muted">All branches.</p>}
        {register === 'repairs' && <p className="gv-muted"></p>}

        {rows && rows.length === 0 && <p className="gv-muted">No rows for these filters.</p>}

        {register === 'old-gold' && rows && rows.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="rows" />
              </div>
              <ListExportButtons
                title="Registers — Old Gold Purchases"
                pageKey="reports.registers"
                rows={pager.filteredRows}
                criteria={criteriaFor(pager.query)}
                columns={[
                  { header: 'Date', value: (r: any) => r.doc_date, kind: 'date' },
                  { header: 'Doc no.', value: (r: any) => docValue(r) },
                  { header: 'Seller', value: (r: any) => r.seller_name ?? null },
                  { header: 'Status', value: (r: any) => statusLabel(r.status) },
                  { header: 'Pure weight (g)', value: (r: any) => r.total_pure, kind: 'gold', total: true },
                  { header: 'Total (Rs)', value: (r: any) => r.total_amount, kind: 'money', total: true },
                  { header: 'Paid (Rs)', value: (r: any) => r.paid_amount, kind: 'money', total: true },
                ]}
              />
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="rows" />
              </div>
              <ListExportButtons
                title="Registers — Sales"
                pageKey="reports.registers"
                rows={pager.filteredRows}
                criteria={criteriaFor(pager.query)}
                columns={[
                  { header: 'Date', value: (r: any) => r.doc_date, kind: 'date' },
                  { header: 'Doc no.', value: (r: any) => docValue(r) },
                  { header: 'Customer', value: (r: any) => r.customer_name ?? 'Walk-in' },
                  { header: 'Status', value: (r: any) => statusLabel(r.status) },
                  { header: 'Total (Rs)', value: (r: any) => r.total_amount, kind: 'money', total: true },
                  { header: 'Discount (Rs)', value: (r: any) => r.discount_total, kind: 'money', total: true },
                  { header: 'Received (Rs)', value: (r: any) => r.received_amount, kind: 'money', total: true },
                  { header: 'Balance (Rs)', value: (r: any) => Number(r.total_amount) - Number(r.received_amount), kind: 'money', total: true },
                ]}
              />
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="rows" />
              </div>
              <ListExportButtons
                title="Registers — Inter-Branch Transfers"
                pageKey="reports.registers"
                rows={pager.filteredRows}
                criteria={criteriaFor(pager.query)}
                columns={[
                  { header: 'Date', value: (r: any) => r.doc_date, kind: 'date' },
                  { header: 'Doc no.', value: (r: any) => `${docNo(r)}${r.is_return ? ' (return)' : ''}` },
                  { header: 'From', value: (r: any) => r.from_branch_name },
                  { header: 'To', value: (r: any) => r.to_branch_name },
                  { header: 'Status', value: (r: any) => statusLabel(r.status) },
                  { header: 'Sent qty', value: (r: any) => r.sent_qty, kind: 'decimal', total: true },
                  { header: 'Sent wt (g)', value: (r: any) => r.sent_weight, kind: 'gold', total: true },
                  { header: 'Received qty', value: (r: any) => (r.received_qty !== null && r.status === 'received' ? r.received_qty : null), kind: 'decimal', total: true },
                  { header: 'Received wt (g)', value: (r: any) => (r.received_weight !== null && r.status === 'received' ? r.received_weight : null), kind: 'gold', total: true },
                  { header: 'Shortage qty', value: (r: any) => r.shortage_qty ?? null, kind: 'decimal', total: true },
                  { header: 'Shortage wt (g)', value: (r: any) => r.shortage_weight ?? null, kind: 'gold', total: true },
                ]}
              />
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="rows" />
              </div>
              <ListExportButtons
                title="Registers — Melting & Refining (by refiner)"
                pageKey="reports.registers"
                rows={pager.filteredRows}
                criteria={criteriaFor(pager.query)}
                columns={[
                  { header: 'Refiner', value: (r: any) => r.refiner_name },
                  { header: 'Jobs', value: (r: any) => r.jobs, kind: 'count', total: true },
                  { header: 'Issued pure (g)', value: (r: any) => r.issued_pure, kind: 'gold', total: true },
                  { header: 'Returned pure (g)', value: (r: any) => r.returned_pure, kind: 'gold', total: true },
                  { header: 'Charges gold (g)', value: (r: any) => r.charges_gold, kind: 'gold', total: true },
                  { header: 'Charges cash (Rs)', value: (r: any) => r.charges_cash, kind: 'money', total: true },
                  { header: 'Loss (g)', value: (r: any) => r.loss, kind: 'gold', total: true },
                ]}
              />
            </div>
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
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={repairPager} noun="repair jobs" />
              </div>
              <ListExportButtons
                title="Registers — Repair Jobs"
                pageKey="reports.registers"
                rows={repairPager.filteredRows}
                criteria={criteriaFor(repairPager.query)}
                columns={[
                  { header: 'Claim no.', value: (r: any) => docNo(r) },
                  { header: 'Date', value: (r: any) => r.doc_date, kind: 'date' },
                  { header: 'Customer', value: (r: any) => r.customer_name },
                  { header: 'Item', value: (r: any) => `${r.item_description ?? ''}${r.is_overdue ? ' (Overdue)' : ''}` },
                  { header: 'Status', value: (r: any) => statusLabel(r.status) },
                  { header: 'Promised', value: (r: any) => r.promised_date ?? null, kind: 'date' },
                  { header: 'Est. charges (Rs)', value: (r: any) => r.estimated_charges, kind: 'money', total: true },
                  { header: 'Final charges (Rs)', value: (r: any) => r.final_charges ?? null, kind: 'money', total: true },
                  { header: 'Paid (Rs)', value: (r: any) => r.paid_amount, kind: 'money', total: true },
                ]}
              />
            </div>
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
                <h4 style={{ margin: '0 0 0.25rem' }}>By type</h4>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                    <RecordPagerBar pager={expSummaryPager} noun="expense types" />
                  </div>
                  <ListExportButtons
                    title="Registers — Expenses by Type"
                    pageKey="reports.registers"
                    rows={expSummaryPager.filteredRows}
                    criteria={criteriaFor(expSummaryPager.query)}
                    columns={[
                      { header: 'Expense type', value: (s) => s.expense_type_name },
                      { header: 'Count', value: (s) => s.n, kind: 'count', total: true },
                      { header: 'Total amount (Rs)', value: (s) => s.total_amount, kind: 'money', total: true },
                      { header: 'Total gold (g)', value: (s) => s.total_gold, kind: 'gold', total: true },
                    ]}
                  />
                </div>
                <div className="gv-table-wrap" style={{ marginBottom: '0.25rem' }}>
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
                <h4 style={{ margin: '0.5rem 0 0.25rem' }}>Detail</h4>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                    <RecordPagerBar pager={expDetailPager} noun="expenses" />
                  </div>
                  <ListExportButtons
                    title="Registers — Expenses Detail"
                    pageKey="reports.registers"
                    rows={expDetailPager.filteredRows}
                    criteria={criteriaFor(expDetailPager.query)}
                    columns={[
                      { header: 'Date', value: (r: any) => r.doc_date, kind: 'date' },
                      { header: 'Doc no.', value: (r: any) => docNo(r) },
                      { header: 'Type', value: (r: any) => r.expense_type_name ?? null },
                      { header: 'Description', value: (r: any) => r.description ?? null },
                      { header: 'Amount (Rs)', value: (r: any) => r.amount, kind: 'money', total: true },
                      { header: 'Gold (g)', value: (r: any) => r.gold_weight, kind: 'gold', total: true },
                    ]}
                  />
                </div>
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
