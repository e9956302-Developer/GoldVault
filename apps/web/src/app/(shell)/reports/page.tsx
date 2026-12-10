'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, apiRaw } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';


// Reports & printing (spec section 10): the API returns fixed report DATA;
// per-company HTML/CSS templates render vouchers separately (Print section
// below). Every figure on this page is read-only — corrections happen in the
// transaction modules, never here.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }

interface BalanceRow {
  id: string; name: string; mobile: string | null;
  is_customer: boolean; is_vendor: boolean; is_refiner: boolean; is_bullion_dealer: boolean;
  gold_balance: string; amount_balance: string;
}
interface LedgerEntry {
  id: string; entity_table: string; entity_id: string; document_no: string | null;
  doc_date: string; d_gold: string; d_amount: string; running_gold: string; running_amount: string;
}
interface LedgerResult {
  party: { id: string; name: string }; from: string; to: string;
  opening: { gold: string; amount: string }; closing: { gold: string; amount: string };
  entries: LedgerEntry[];
}
interface StockResult {
  branchId: string;
  stock: { product_id: string; product_name: string; qty: string; weight: string }[];
  inTransit: { product_id: string; product_name: string; qty: string; weight: string }[];
}
interface CashResult {
  branchId: string;
  counters: {
    session_id: string; counter_name: string; opened_at: string;
    opening_gold: string; opening_cash: string; movements_gold: string; movements_cash: string;
    expected_gold: string; expected_cash: string;
  }[];
  totals: { expectedGold: string; expectedCash: string };
}
interface DailyResult {
  branchId: string; date: string;
  families: { family: string; n: string; amount_delta?: string; gold_delta?: string }[];
}
interface ExpenseResult {
  detail: any[];
  summary: { expense_type_name: string | null; n: string; total_amount: string; total_gold: string }[];
}
interface TemplateRow {
  id: string; company_id: string | null; doc_type: string; name: string;
  html_body: string; css: string; paper_size: string; is_active: boolean;
  created_at: string; updated_at: string;
  branch_id?: string | null; branch_name?: string | null; created_by?: string | null;
}

const VOUCHER_TYPES: { value: string; label: string }[] = [
  { value: 'gold_cast', label: 'Gold Cast' },
  { value: 'gold_cast_jewellery', label: 'Gold Cast Jewellery' },
  { value: 'jewellery_order', label: 'Jewellery Order' },
  { value: 'jewellery_receive', label: 'Jewellery Receive' },
  { value: 'gold_cash', label: 'Gold / Cash' },
  { value: 'old_gold_purchase', label: 'Old Gold Purchase' },
  { value: 'ready_made_sale', label: 'Ready-made Sale' },
  { value: 'repair_job', label: 'Repair Job' },
  { value: 'workshop_job', label: 'Workshop Job' },
  { value: 'workshop_return', label: 'Workshop Return' },
  { value: 'melting', label: 'Melting & Refining' },
  { value: 'payslip', label: 'Payslip (doc id = payroll line id)' },
];
const voucherLabel = (v: string) => VOUCHER_TYPES.find((t) => t.value === v)?.label ?? v;

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)', color: 'var(--gv-ink)', fontSize: '1rem' };
const badgeStyle: React.CSSProperties = { display: 'inline-block', fontSize: '0.8rem', padding: '0.1rem 0.55rem', border: '1px solid var(--gv-line)', borderRadius: '999px', whiteSpace: 'nowrap' };
const filterGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem', alignItems: 'end' };

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function fmtGold(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtGold4(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}
function fmtRs(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtQty(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function today(): string { return new Date().toLocaleDateString('en-CA'); }
function monthStart(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; }
function docNo(r: any): string { return r.company_doc_no ?? '—'; }
function statusLabel(s: string): string { return String(s ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()); }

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

// The voucher route returns raw HTML/PDF, not JSON, so it goes through
// apiRaw (same token + transparent refresh as api(), raw Response back).
async function fetchVoucherBlob(docType: string, docId: string, format: 'html' | 'pdf'): Promise<Blob> {
  const res = await apiRaw(`/print/voucher/${encodeURIComponent(docType)}/${encodeURIComponent(docId)}?format=${format}`);
  return res.blob();
}

export default function ReportsPage() {
  const pages = useCompanyPages();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);

  // 1. Party balances
  const [balRole, setBalRole] = useState('');
  const [balances, setBalances] = useState<BalanceRow[] | null>(null);
  const [balBusy, setBalBusy] = useState(false);

  // 2. Party ledger
  const [ledgerParty, setLedgerParty] = useState('');
  const [ledgerFrom, setLedgerFrom] = useState(monthStart());
  const [ledgerTo, setLedgerTo] = useState(today());
  const [ledger, setLedger] = useState<LedgerResult | null>(null);
  const [ledgerBusy, setLedgerBusy] = useState(false);

  // 3. Stock
  const [stockBranch, setStockBranch] = useState('');
  const [stock, setStock] = useState<StockResult | null>(null);
  const [stockBusy, setStockBusy] = useState(false);

  // 4. Cash in hand
  const [cashBranch, setCashBranch] = useState('');
  const [cash, setCash] = useState<CashResult | null>(null);
  const [cashBusy, setCashBusy] = useState(false);

  // 5. Daily summary
  const [dailyBranch, setDailyBranch] = useState('');
  const [dailyDate, setDailyDate] = useState(today());
  const [daily, setDaily] = useState<DailyResult | null>(null);
  const [dailyBusy, setDailyBusy] = useState(false);

  // 6. Registers
  const [register, setRegister] = useState<RegisterKey>('old-gold');
  const [regFrom, setRegFrom] = useState(monthStart());
  const [regTo, setRegTo] = useState(today());
  const [regBranch, setRegBranch] = useState('');
  const [regStatus, setRegStatus] = useState('');
  const [regRows, setRegRows] = useState<any[] | null>(null);
  const [regExpenses, setRegExpenses] = useState<ExpenseResult | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  // 7. Print voucher
  const [vType, setVType] = useState('gold_cash');
  const [vId, setVId] = useState('');
  const [vBusy, setVBusy] = useState('');

  // 8. Templates
  const [templates, setTemplates] = useState<TemplateRow[] | null>(null);
  const [tplFilter, setTplFilter] = useState('');
  const [tplBusy, setTplBusy] = useState(false);
  const [tplForm, setTplForm] = useState<{ id: string | null; docType: string; name: string; paperSize: string; isActive: boolean; css: string; htmlBody: string; branchId: string } | null>(null);
  const [tplBranchFilter, setTplBranchFilter] = useState('');
  const [tplRestoreSampleId, setTplRestoreSampleId] = useState<string | null>(null);
  const [tplSaving, setTplSaving] = useState(false);
  const [tplShowDeleted, setTplShowDeleted] = useState(false);
  const [deletedTemplates, setDeletedTemplates] = useState<TemplateRow[] | null>(null);
  const [tplDeletingId, setTplDeletingId] = useState<string | null>(null);
  const [tplDeleteReason, setTplDeleteReason] = useState('');

  const fail = (err: any) => { setError(err.message ?? String(err)); setNotice(''); };
  const note = (msg: string) => { setNotice(msg); setError(''); };

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        if (profile.branches[0]) {
          setStockBranch((v) => v || profile.branches[0].id);
          setCashBranch((v) => v || profile.branches[0].id);
          setDailyBranch((v) => v || profile.branches[0].id);
        }
      } catch (err: any) { fail(err); }
      try { setParties(await api<PartyOpt[]>('/parties?limit=200')); } catch (err: any) { fail(err); }
      // Ledger deep link from the Parties page: /reports?party=<id>
      const deepParty = new URLSearchParams(window.location.search).get('party');
      if (deepParty) {
        setLedgerParty(deepParty);
        void loadLedger(deepParty);
      }
    })();
  }, []);

  const loadBalances = useCallback(async (role: string) => {
    setBalBusy(true);
    try { setBalances(await api<BalanceRow[]>(`/reports/party-balances${role ? `?role=${role}` : ''}`)); }
    catch (err: any) { fail(err); }
    finally { setBalBusy(false); }
  }, []);
  useEffect(() => { loadBalances(''); }, [loadBalances]);

  const loadTemplates = useCallback(async (docType: string, branchId = '') => {
    setTplBusy(true);
    try {
      const qs = new URLSearchParams();
      if (docType) qs.set('docType', docType);
      if (branchId) qs.set('branchId', branchId);
      const q = qs.toString();
      setTemplates(await api<TemplateRow[]>(`/print/templates${q ? `?${q}` : ''}`));
    }
    catch (err: any) { fail(err); }
    finally { setTplBusy(false); }
  }, []);

  async function restoreSampleTemplate(id: string) {
    setTplBusy(true);
    try {
      await api(`/print/templates/${id}/restore-sample`, { method: 'POST', body: '{}' });
      setTplRestoreSampleId(null);
      note('Sample design restored.');
      await loadTemplates(tplFilter, tplBranchFilter);
    } catch (err: any) { fail(err); } finally { setTplBusy(false); }
  }
  const loadDeletedTemplates = useCallback(async () => {
    try { setDeletedTemplates(await api<TemplateRow[]>('/print/templates?deleted=1')); }
    catch (err: any) { fail(err); }
  }, []);
  useEffect(() => { if (tplShowDeleted) loadDeletedTemplates(); }, [tplShowDeleted, loadDeletedTemplates]);

  async function deleteTemplate(id: string) {
    if (!tplDeleteReason.trim()) { fail(new Error('A reason is required to delete a template.')); return; }
    setTplBusy(true);
    try {
      await api(`/print/templates/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: tplDeleteReason.trim() }) });
      setTplDeletingId(null); setTplDeleteReason('');
      note('Template deleted.');
      await loadTemplates(tplFilter, tplBranchFilter); if (tplShowDeleted) await loadDeletedTemplates();
    } catch (err: any) { fail(err); } finally { setTplBusy(false); }
  }
  async function restoreTemplate(id: string) {
    setTplBusy(true);
    try {
      await api(`/print/templates/${id}/restore`, { method: 'POST', body: '{}' });
      note('Template restored.');
      await loadTemplates(tplFilter, tplBranchFilter); if (tplShowDeleted) await loadDeletedTemplates();
    } catch (err: any) { fail(err); } finally { setTplBusy(false); }
  }
  useEffect(() => { loadTemplates(''); }, [loadTemplates]);

  async function loadLedger(partyId = ledgerParty) {
    if (!partyId) { setError('Choose a party first.'); return; }
    setLedgerBusy(true);
    try { setLedger(await api<LedgerResult>(`/reports/party-ledger/${partyId}?from=${ledgerFrom}&to=${ledgerTo}`)); }
    catch (err: any) { fail(err); }
    finally { setLedgerBusy(false); }
  }
  async function loadStock() {
    if (!stockBranch) { setError('Choose a branch first.'); return; }
    setStockBusy(true);
    try { setStock(await api<StockResult>(`/reports/stock?branchId=${stockBranch}`)); }
    catch (err: any) { fail(err); }
    finally { setStockBusy(false); }
  }
  async function loadCash() {
    if (!cashBranch) { setError('Choose a branch first.'); return; }
    setCashBusy(true);
    try { setCash(await api<CashResult>(`/reports/cash-in-hand?branchId=${cashBranch}`)); }
    catch (err: any) { fail(err); }
    finally { setCashBusy(false); }
  }
  async function loadDaily() {
    if (!dailyBranch) { setError('Choose a branch first.'); return; }
    setDailyBusy(true);
    try { setDaily(await api<DailyResult>(`/reports/daily?branchId=${dailyBranch}&date=${dailyDate}`)); }
    catch (err: any) { fail(err); }
    finally { setDailyBusy(false); }
  }

  async function loadRegister() {
    setRegBusy(true);
    setRegRows(null); setRegExpenses(null);
    try {
      if (register === 'old-gold') setRegRows(await api<any[]>(`/reports/old-gold-register?from=${regFrom}&to=${regTo}`));
      else if (register === 'sales') setRegRows(await api<any[]>(`/reports/sales-register?from=${regFrom}&to=${regTo}`));
      else if (register === 'transfers') setRegRows(await api<any[]>('/reports/transfers'));
      else if (register === 'melting') setRegRows(await api<any[]>('/reports/melting'));
      else if (register === 'repairs') setRegRows(await api<any[]>(`/reports/repairs${regBranch ? `?branchId=${regBranch}` : ''}`));
      else if (register === 'expenses') setRegExpenses(await api<ExpenseResult>(`/reports/expenses?from=${regFrom}&to=${regTo}`));
    } catch (err: any) { fail(err); }
    finally { setRegBusy(false); }
  }

  async function openVoucher(format: 'html' | 'pdf') {
    if (!vId.trim()) { setError('Enter the document id to print.'); return; }
    setVBusy(format);
    try {
      const blob = await fetchVoucherBlob(vType, vId.trim(), format);
      const url = URL.createObjectURL(blob);
      if (format === 'html') {
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const a = document.createElement('a');
        a.href = url; a.download = `${vType}-${vId.trim()}.pdf`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      note(`${voucherLabel(vType)} voucher ${format === 'html' ? 'opened' : 'downloaded'}.`);
    } catch (err: any) { fail(err); }
    finally { setVBusy(''); }
  }

  async function saveTemplate() {
    if (!tplForm) return;
    setTplSaving(true);
    try {
      await api('/print/templates', {
        method: 'POST',
        body: JSON.stringify({
          id: tplForm.id ?? undefined,
          docType: tplForm.docType,
          name: tplForm.name,
          htmlBody: tplForm.htmlBody,
          css: tplForm.css,
          paperSize: tplForm.paperSize,
          isActive: tplForm.isActive,
          branchId: tplForm.branchId || undefined,
        }),
      });
      note(tplForm.id ? 'Template saved.' : 'Company template created — it now takes precedence over the platform default for this document type.');
      setTplForm(null);
      await loadTemplates(tplFilter, tplBranchFilter);
    } catch (err: any) { fail(err); }
    finally { setTplSaving(false); }
  }

  const balTotals = (balances ?? []).reduce(
    (acc, r) => ({ gold: acc.gold + Number(r.gold_balance), amount: acc.amount + Number(r.amount_balance) }),
    { gold: 0, amount: 0 },
  );
  const repairRows = register === 'repairs' && regRows && regStatus
    ? regRows.filter((r) => r.status === regStatus)
    : regRows;

  const balPager = useRecordPager(balances ?? [], (r) => [
    r.name, r.mobile ?? '',
    [r.is_customer && 'Customer', r.is_vendor && 'Vendor', r.is_refiner && 'Refiner', r.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(' '),
    r.gold_balance, r.amount_balance,
  ].join(' '));
  const ledgerPager = useRecordPager(ledger?.entries ?? [], (e) => [
    e.document_no ?? '', e.entity_table, fmtDate(e.doc_date), e.d_gold, e.d_amount,
  ].join(' '));
  const stockPager = useRecordPager(stock?.stock ?? [], (r) => r.product_name);
  const transitPager = useRecordPager(stock?.inTransit ?? [], (r) => r.product_name);
  const cashPager = useRecordPager(cash?.counters ?? [], (c) => c.counter_name);
  const dailyPager = useRecordPager(daily?.families ?? [], (f) => f.family);
  const regPager = useRecordPager(regRows ?? []);
  const repairPager = useRecordPager(repairRows ?? [], (r: any) => [
    docNo(r), r.customer_name ?? '', r.item_description ?? '', statusLabel(r.status), fmtDate(r.doc_date),
  ].join(' '));
  const expSummaryPager = useRecordPager(regExpenses?.summary ?? [], (s) => s.expense_type_name ?? '');
  const expDetailPager = useRecordPager(regExpenses?.detail ?? [], (r: any) => [
    docNo(r), r.expense_type_name ?? '', r.description ?? '', fmtDate(r.doc_date),
  ].join(' '));
  const tplPager = useRecordPager(templates ?? [], (t) => [
    voucherLabel(t.doc_type), t.name, t.paper_size, t.branch_name ?? '', t.company_id === null ? 'Platform default' : 'Your company',
  ].join(' '));
  const delTplPager = useRecordPager(deletedTemplates ?? [], (t) => [
    voucherLabel(t.doc_type), t.name, (t as any).delete_reason ?? '',
  ].join(' '));

  const branchOptions = (includeAll: boolean) => (
    <>
      {includeAll && <option value="">All branches</option>}
      {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
    </>
  );

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Reports</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Positive balances mean the party owes the shop.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      {/* ---------- 1. Party balances ---------- */}
      {sectionVisible(pages, 'reports.party_balances') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Party Balances</h3>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Role</label>
            <select value={balRole} onChange={(e) => setBalRole(e.target.value)} style={selectStyle}>
              <option value="">All parties</option>
              <option value="customer">Customers</option>
              <option value="vendor">Vendors / Suppliers</option>
              <option value="refiner">Refiners</option>
              <option value="bullion_dealer">Bullion dealers</option>
            </select>
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={balBusy} onClick={() => loadBalances(balRole)}>
              {balBusy ? 'Loading…' : 'Show balances'}
            </button>
          </div>
        </div>
        {!balances && <p className="gv-muted">Loading…</p>}
        {balances && balances.length === 0 && <p className="gv-muted">No parties match this filter.</p>}
        {balances && balances.length > 0 && (
          <>
          <RecordPagerBar pager={balPager} noun="parties" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Party</th><th>Roles</th><th>Mobile</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th></tr></thead>
              <tbody>
                {balPager.pageRows.map((r) => (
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
                  <td colSpan={3}><strong>Total ({balances.length} parties)</strong></td>
                  <td className="gv-num"><strong>{fmtGold(balTotals.gold)}</strong></td>
                  <td className="gv-num"><strong>{fmtRs(balTotals.amount)}</strong></td>
                </tr>
              </tbody>
            </table>
            </div>
          </div>
          </>
        )}
      </div>

      {/* ---------- 2. Party ledger ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.party_ledger') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Party Ledger</h3>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Party</label>
            <select value={ledgerParty} onChange={(e) => setLedgerParty(e.target.value)} style={selectStyle}>
              <option value="">Choose a party…</option>
              {parties.map((p) => <option key={p.id} value={p.id}>{p.name}{p.mobile ? ` — ${p.mobile}` : ''}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>From</label>
            <input type="date" value={ledgerFrom} onChange={(e) => setLedgerFrom(e.target.value)} />
          </div>
          <div className="gv-field">
            <label>To</label>
            <input type="date" value={ledgerTo} onChange={(e) => setLedgerTo(e.target.value)} />
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={ledgerBusy} onClick={() => void loadLedger()}>
              {ledgerBusy ? 'Loading…' : 'Show ledger'}
            </button>
          </div>
        </div>
        {ledger && (
          <>
            <p style={{ margin: '0 0 0.5rem' }}>
              <strong>{ledger.party.name}</strong>
              <span className="gv-muted"> — opening balance: </span>{fmtGold(ledger.opening.gold)} g · Rs {fmtRs(ledger.opening.amount)}
              <span className="gv-muted"> — closing balance: </span>{fmtGold(ledger.closing.gold)} g · Rs {fmtRs(ledger.closing.amount)}
            </p>
            {ledger.entries.length === 0 && <p className="gv-muted">No movements in this period.</p>}
            {ledger.entries.length > 0 && (
              <>
              <RecordPagerBar pager={ledgerPager} noun="entries" />
              <div style={{ overflowX: 'auto' }}>
                <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead><tr><th>Date</th><th>Document</th><th className="gv-num">Gold Δ (g)</th><th className="gv-num">Amount Δ (Rs)</th><th className="gv-num">Balance gold (g)</th><th className="gv-num">Balance cash (Rs)</th></tr></thead>
                  <tbody>
                    {ledgerPager.pageRows.map((e) => (
                      <tr key={e.id}>
                        <td>{fmtDate(e.doc_date)}</td>
                        <td>{e.document_no ?? '—'} <span className="gv-muted">({e.entity_table.replace(/_documents$/, '').replace(/_/g, ' ')})</span></td>
                        <td className="gv-num">{fmtGold(e.d_gold)}</td>
                        <td className="gv-num">{fmtRs(e.d_amount)}</td>
                        <td className="gv-num">{fmtGold(e.running_gold)}</td>
                        <td className="gv-num">{fmtRs(e.running_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
              </>
            )}
          </>
        )}
      </div>

      {/* ---------- 3. Stock ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.stock_report') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Stock Report</h3>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Branch</label>
            <select value={stockBranch} onChange={(e) => setStockBranch(e.target.value)} style={selectStyle}>{branchOptions(false)}</select>
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={stockBusy} onClick={loadStock}>
              {stockBusy ? 'Loading…' : 'Show stock'}
            </button>
          </div>
        </div>
        {stock && stock.stock.length === 0 && <p className="gv-muted">No stock recorded for this branch.</p>}
        {stock && stock.stock.length > 0 && (
          <>
          <RecordPagerBar pager={stockPager} noun="products" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
              <tbody>
                {stockPager.pageRows.map((r) => (
                  <tr key={r.product_id}><td>{r.product_name}</td><td className="gv-num">{fmtQty(r.qty)}</td><td className="gv-num">{fmtGold(r.weight)}</td></tr>
                ))}
                <tr>
                  <td><strong>Total</strong></td>
                  <td className="gv-num"><strong>{fmtQty(stock.stock.reduce((a, r) => a + Number(r.qty), 0))}</strong></td>
                  <td className="gv-num"><strong>{fmtGold(stock.stock.reduce((a, r) => a + Number(r.weight), 0))}</strong></td>
                </tr>
              </tbody>
            </table>
            </div>
          </div>
          </>
        )}
        {stock && stock.inTransit.length > 0 && (
          <>
            <h4 style={{ marginBottom: '0.25rem' }}>In transit (all branches)</h4>
            <RecordPagerBar pager={transitPager} noun="products" />
            <div style={{ overflowX: 'auto' }}>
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
            </div>
          </>
        )}
      </div>

      {/* ---------- 4. Cash in hand ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.cash_in_hand') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Cash in Hand</h3>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Branch</label>
            <select value={cashBranch} onChange={(e) => setCashBranch(e.target.value)} style={selectStyle}>{branchOptions(false)}</select>
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={cashBusy} onClick={loadCash}>
              {cashBusy ? 'Loading…' : 'Show cash in hand'}
            </button>
          </div>
        </div>
        {cash && cash.counters.length === 0 && <p className="gv-muted">No counter session is open at this branch.</p>}
        {cash && cash.counters.length > 0 && (
          <>
          <RecordPagerBar pager={cashPager} noun="counters" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Counter</th><th>Opened</th><th className="gv-num">Opening gold (g)</th><th className="gv-num">Opening cash (Rs)</th><th className="gv-num">Movements gold (g)</th><th className="gv-num">Movements cash (Rs)</th><th className="gv-num">Expected gold (g)</th><th className="gv-num">Expected cash (Rs)</th></tr></thead>
              <tbody>
                {cashPager.pageRows.map((c) => (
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
                  <td className="gv-num"><strong>{fmtGold(cash.totals.expectedGold)}</strong></td>
                  <td className="gv-num"><strong>{fmtRs(cash.totals.expectedCash)}</strong></td>
                </tr>
              </tbody>
            </table>
            </div>
          </div>
          </>
        )}
      </div>

      {/* ---------- 5. Daily summary ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.daily_summary') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Daily Summary</h3>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Branch</label>
            <select value={dailyBranch} onChange={(e) => setDailyBranch(e.target.value)} style={selectStyle}>{branchOptions(false)}</select>
          </div>
          <div className="gv-field">
            <label>Date</label>
            <input type="date" value={dailyDate} onChange={(e) => setDailyDate(e.target.value)} />
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={dailyBusy} onClick={loadDaily}>
              {dailyBusy ? 'Loading…' : 'Show day'}
            </button>
          </div>
        </div>
        {daily && daily.families.length === 0 && <p className="gv-muted">Nothing was posted at this branch on {fmtDate(daily.date)}.</p>}
        {daily && daily.families.length > 0 && (
          <>
          <RecordPagerBar pager={dailyPager} noun="families" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Family</th><th className="gv-num">Documents</th><th className="gv-num">Gold Δ (g)</th><th className="gv-num">Amount Δ (Rs)</th></tr></thead>
              <tbody>
                {dailyPager.pageRows.map((f) => (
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
          </div>
          </>
        )}
      </div>

      {/* ---------- 6. Registers ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.registers') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Registers</h3>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Register</label>
            <select value={register} onChange={(e) => { setRegister(e.target.value as RegisterKey); setRegRows(null); setRegExpenses(null); }} style={selectStyle}>
              {REGISTERS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          {(register === 'old-gold' || register === 'sales' || register === 'expenses') && (
            <>
              <div className="gv-field">
                <label>From</label>
                <input type="date" value={regFrom} onChange={(e) => setRegFrom(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>To</label>
                <input type="date" value={regTo} onChange={(e) => setRegTo(e.target.value)} />
              </div>
            </>
          )}
          {register === 'repairs' && (
            <>
              <div className="gv-field">
                <label>Branch</label>
                <select value={regBranch} onChange={(e) => setRegBranch(e.target.value)} style={selectStyle}>{branchOptions(true)}</select>
              </div>
              <div className="gv-field">
                <label>Status</label>
                <select value={regStatus} onChange={(e) => setRegStatus(e.target.value)} style={selectStyle}>
                  <option value="">All statuses</option>
                  {REPAIR_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </div>
            </>
          )}
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={regBusy} onClick={loadRegister}>
              {regBusy ? 'Loading…' : 'Show register'}
            </button>
          </div>
        </div>
        {register === 'transfers' && <p className="gv-muted">Latest 200 transfers, all branches.</p>}
        {register === 'melting' && <p className="gv-muted">Loss = issued pure − returned pure − gold charges.</p>}
        {register === 'repairs' && <p className="gv-muted">Latest 200 repair jobs.</p>}

        {regRows && regRows.length === 0 && <p className="gv-muted">No rows for these filters.</p>}

        {register === 'old-gold' && regRows && regRows.length > 0 && (
          <>
          <RecordPagerBar pager={regPager} noun="rows" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Date</th><th>Doc no.</th><th>Seller</th><th>Status</th><th className="gv-num">Pure weight (g)</th><th className="gv-num">Total (Rs)</th><th className="gv-num">Paid (Rs)</th></tr></thead>
              <tbody>
                {regPager.pageRows.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.doc_date)}</td>
                    <td>{docNo(r)}{r.is_return ? ' (return)' : ''}<br /><span className="gv-muted">{r.branch_serial_no ?? ''}</span></td>
                    <td>{r.seller_name ?? r.seller_name ?? '—'}</td>
                    <td>{statusLabel(r.status)}</td>
                    <td className="gv-num">{fmtGold4(r.total_pure)}</td>
                    <td className="gv-num">{fmtRs(r.total_amount)}</td>
                    <td className="gv-num">{fmtRs(r.paid_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          </>
        )}

        {register === 'sales' && regRows && regRows.length > 0 && (
          <>
          <RecordPagerBar pager={regPager} noun="rows" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Date</th><th>Doc no.</th><th>Customer</th><th>Status</th><th className="gv-num">Total (Rs)</th><th className="gv-num">Discount (Rs)</th><th className="gv-num">Received (Rs)</th><th className="gv-num">Balance (Rs)</th></tr></thead>
              <tbody>
                {regPager.pageRows.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.doc_date)}</td>
                    <td>{docNo(r)}{r.is_return ? ' (return)' : ''}<br /><span className="gv-muted">{r.branch_serial_no ?? ''}</span></td>
                    <td>{r.customer_name ?? r.customer_name ?? 'Walk-in'}</td>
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
          </div>
          </>
        )}

        {register === 'transfers' && regRows && regRows.length > 0 && (
          <>
          <RecordPagerBar pager={regPager} noun="rows" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Date</th><th>Doc no.</th><th>From</th><th>To</th><th>Status</th><th className="gv-num">Sent qty</th><th className="gv-num">Sent wt (g)</th><th className="gv-num">Received qty</th><th className="gv-num">Received wt (g)</th><th className="gv-num">Shortage qty</th><th className="gv-num">Shortage wt (g)</th></tr></thead>
              <tbody>
                {regPager.pageRows.map((r) => (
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
          </div>
          </>
        )}

        {register === 'melting' && regRows && regRows.length > 0 && (
          <>
          <RecordPagerBar pager={regPager} noun="rows" />
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Refiner</th><th className="gv-num">Jobs</th><th className="gv-num">Issued pure (g)</th><th className="gv-num">Returned pure (g)</th><th className="gv-num">Charges gold (g)</th><th className="gv-num">Charges cash (Rs)</th><th className="gv-num">Loss (g)</th></tr></thead>
              <tbody>
                {regPager.pageRows.map((r) => (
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
          </div>
          </>
        )}

        {register === 'repairs' && repairRows && repairRows.length > 0 && (
          <>
          <RecordPagerBar pager={repairPager} noun="repair jobs" />
          <div style={{ overflowX: 'auto' }}>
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
          </div>
          </>
        )}
        {register === 'repairs' && regRows && regRows.length > 0 && repairRows && repairRows.length === 0 && (
          <p className="gv-muted">No repair jobs with this status in the loaded rows.</p>
        )}

        {register === 'expenses' && regExpenses && (
          <>
            {regExpenses.summary.length > 0 && (
              <>
                <h4 style={{ marginBottom: '0.25rem' }}>By type</h4>
                <RecordPagerBar pager={expSummaryPager} noun="expense types" />
                <div style={{ overflowX: 'auto', marginBottom: '0.75rem' }}>
                  <div className="gv-table-wrap">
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
                </div>
              </>
            )}
            {regExpenses.detail.length === 0 && <p className="gv-muted">No posted expenses in this period.</p>}
            {regExpenses.detail.length > 0 && (
              <>
                <h4 style={{ marginBottom: '0.25rem' }}>Detail</h4>
                <RecordPagerBar pager={expDetailPager} noun="expenses" />
                <div style={{ overflowX: 'auto' }}>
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
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* ---------- 7. Print voucher ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.print_voucher') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Print Voucher</h3>
        <div style={{ ...filterGrid, marginBottom: '0.25rem' }}>
          <div className="gv-field">
            <label>Document type</label>
            <select value={vType} onChange={(e) => setVType(e.target.value)} style={selectStyle}>
              {VOUCHER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Document id</label>
            <input value={vId} onChange={(e) => setVId(e.target.value)} placeholder="e.g. 3f8a…" />
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={!!vBusy} onClick={() => openVoucher('html')}>
              {vBusy === 'html' ? 'Opening…' : 'Open HTML'}
            </button>
            <button type="button" className="gv-btn-secondary" disabled={!!vBusy} onClick={() => openVoucher('pdf')}>
              {vBusy === 'pdf' ? 'Preparing…' : 'Download PDF'}
            </button>
          </div>
        </div>
      </div>

      {/* ---------- 8. Print templates ---------- */}
      </>)}
      {sectionVisible(pages, 'reports.print_templates') && (<>
      <div className="gv-card" style={{ padding: '1rem' }}>
        <h3 style={{ marginTop: 0 }}>Print Templates</h3>
        <p className="gv-muted" style={{ marginTop: '-0.25rem' }}>
          Platform defaults cannot be edited or deleted — copy one to make it yours.
        </p>
        <div style={{ ...filterGrid, marginBottom: '0.75rem' }}>
          <div className="gv-field">
            <label>Document type</label>
            <select value={tplFilter} onChange={(e) => { setTplFilter(e.target.value); loadTemplates(e.target.value, tplBranchFilter); }} style={selectStyle}>
              <option value="">All types</option>
              {VOUCHER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Branch</label>
            <select value={tplBranchFilter} onChange={(e) => { setTplBranchFilter(e.target.value); loadTemplates(tplFilter, e.target.value); }} style={selectStyle}>
              <option value="">All scopes</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <button
              type="button" className="gv-btn" style={{ width: 'auto' }}
              onClick={() => setTplForm({ id: null, docType: tplFilter || 'gold_cash', name: '', paperSize: 'A4', isActive: true, css: '', htmlBody: '', branchId: tplBranchFilter })}
            >
              New company template
            </button>
          </div>
        </div>

        {tplBusy && <p className="gv-muted">Loading…</p>}
        {templates && templates.length === 0 && <p className="gv-muted">No templates for this filter.</p>}
        {templates && templates.length > 0 && (
          <>
          <RecordPagerBar pager={tplPager} noun="templates" />
          <div style={{ overflowX: 'auto', marginBottom: tplForm ? '1rem' : 0 }}>
            <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Document type</th><th>Name</th><th>Owner</th><th>Branch</th><th>Paper</th><th>Active</th><th>Updated</th><th></th></tr></thead>
              <tbody>
                {tplPager.pageRows.map((t) => (
                  <tr key={t.id}>
                    <td>{voucherLabel(t.doc_type)}</td>
                    <td>{t.name}</td>
                    <td>{t.company_id === null
                      ? <span style={badgeStyle}>Platform default</span>
                      : <span style={{ ...badgeStyle, color: 'var(--gv-accent)', borderColor: 'var(--gv-accent)' }}>Your company</span>}
                      {t.company_id !== null && !t.created_by && <div className="gv-muted" style={{ fontSize: '0.8rem', marginTop: '0.2rem' }}>Sample — seeded by system</div>}
                    </td>
                    <td>{t.branch_id ? (t.branch_name ?? 'Branch') : <span className="gv-muted">Company-wide</span>}</td>
                    <td>{t.paper_size}</td>
                    <td>{t.is_active ? 'Yes' : 'No'}</td>
                    <td>{fmtDate(t.updated_at)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {t.company_id === null ? (
                        <button
                          type="button" className="gv-btn-secondary"
                          onClick={() => setTplForm({ id: null, docType: t.doc_type, name: `${t.name} (company copy)`, paperSize: t.paper_size, isActive: true, css: t.css, htmlBody: t.html_body, branchId: '' })}
                        >
                          Copy to company
                        </button>
                      ) : (
                        <button
                          type="button" className="gv-btn-secondary"
                          onClick={() => setTplForm({ id: t.id, docType: t.doc_type, name: t.name, paperSize: t.paper_size, isActive: t.is_active, css: t.css, htmlBody: t.html_body, branchId: t.branch_id ?? '' })}
                        >
                          View / edit
                        </button>
                      )}
                      {t.company_id !== null && t.branch_id && t.doc_type === 'gold_cast' && (tplRestoreSampleId === t.id ? (
                        <>
                          {' '}<span>Restore the sample design for “{t.name}”? </span>
                          <button type="button" className="gv-btn-secondary" disabled={tplBusy} onClick={() => restoreSampleTemplate(t.id)}>Confirm restore</button>{' '}
                          <button type="button" className="gv-btn-secondary" onClick={() => setTplRestoreSampleId(null)}>Cancel</button>
                        </>
                      ) : (
                        <>{' '}<button type="button" className="gv-btn-secondary" disabled={tplBusy} onClick={() => setTplRestoreSampleId(t.id)}>Restore sample design</button></>
                      ))}
                      {t.company_id !== null && (tplDeletingId === t.id ? (
                        <>
                          {' '}<input value={tplDeleteReason} onChange={(e) => setTplDeleteReason(e.target.value)} placeholder="Reason" style={{ width: '9rem' }} />{' '}
                          <button type="button" className="gv-btn-secondary" disabled={tplBusy} onClick={() => deleteTemplate(t.id)}>Confirm</button>{' '}
                          <button type="button" className="gv-btn-secondary" onClick={() => setTplDeletingId(null)}>Cancel</button>
                        </>
                      ) : (
                        <>{' '}<button type="button" className="gv-btn-secondary" disabled={tplBusy} onClick={() => { setTplDeletingId(t.id); setTplDeleteReason(''); }}>Delete</button></>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          </>
        )}

        <p>
          <label style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
            <input type="checkbox" checked={tplShowDeleted} onChange={(e) => setTplShowDeleted(e.target.checked)} /> Show deleted templates
          </label>
        </p>
        {tplShowDeleted && deletedTemplates !== null && (
          deletedTemplates.length === 0
            ? <p className="gv-muted">No deleted templates.</p>
            : (
              <>
              <RecordPagerBar pager={delTplPager} noun="deleted templates" />
              <div style={{ overflowX: 'auto', marginBottom: '1rem' }}>
                <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead><tr><th>Document type</th><th>Name</th><th>Delete reason</th><th></th></tr></thead>
                  <tbody>
                    {delTplPager.pageRows.map((t) => (
                      <tr key={t.id}>
                        <td>{voucherLabel(t.doc_type)}</td>
                        <td>{t.name}</td>
                        <td>{(t as any).delete_reason ?? '—'}</td>
                        <td><button type="button" className="gv-btn-secondary" disabled={tplBusy} onClick={() => restoreTemplate(t.id)}>Restore</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
              </>
            )
        )}

        {tplForm && (
          <div style={{ borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
            <h4 style={{ marginTop: 0 }}>{tplForm.id ? `Edit template — ${tplForm.name}` : 'New company template'}</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field">
                <label>Document type</label>
                <select value={tplForm.docType} disabled={!!tplForm.id} onChange={(e) => setTplForm({ ...tplForm, docType: e.target.value })} style={selectStyle}>
                  {VOUCHER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div className="gv-field">
                <label>Name</label>
                <input value={tplForm.name} onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })} />
              </div>
              <div className="gv-field">
                <label>Scope</label>
                <select value={tplForm.branchId} onChange={(e) => setTplForm({ ...tplForm, branchId: e.target.value })} style={selectStyle}>
                  <option value="">Company-wide</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div className="gv-field">
                <label>Paper size</label>
                <select value={tplForm.paperSize} onChange={(e) => setTplForm({ ...tplForm, paperSize: e.target.value })} style={selectStyle}>
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="thermal80">Thermal 80mm</option>
                </select>
              </div>
              <div className="gv-field">
                <label>Active</label>
                <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', paddingTop: '0.55rem' }}>
                  <input type="checkbox" checked={tplForm.isActive} onChange={(e) => setTplForm({ ...tplForm, isActive: e.target.checked })} />
                </label>
              </div>
            </div>
            <div className="gv-field">
              <label>CSS</label>
              <textarea value={tplForm.css} onChange={(e) => setTplForm({ ...tplForm, css: e.target.value })} rows={4} style={{ width: '100%', fontFamily: 'monospace', fontSize: '0.85rem' }} />
            </div>
            <div className="gv-field">
              <label>HTML body</label>
              <textarea value={tplForm.htmlBody} onChange={(e) => setTplForm({ ...tplForm, htmlBody: e.target.value })} rows={14} style={{ width: '100%', fontFamily: 'monospace', fontSize: '0.85rem' }} />
            </div>
            <p className="gv-muted">
              Placeholders: {'{{company_name}}'}, {'{{doc_no}}'}, {'{{party_name}}'}, {'{{#each lines}}…{{/each}}'}
            </p>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={tplSaving || !tplForm.name.trim() || !tplForm.htmlBody.trim()} onClick={saveTemplate}>
                {tplSaving ? 'Saving…' : tplForm.id ? 'Save changes' : 'Create template'}
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => setTplForm(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      </>)}
    </div>
  );
}
