'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons, type ListColumn } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ActionButton, ConfirmAction, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';
import { SummaryStrip } from '@/components/summary-strip';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface PaymentRow {
  id: string;
  invoice_id: string;
  company_id: string;
  company_name: string;
  invoice_no: string;
  branch_name: string | null;
  branch_code: string | null;
  amount: string;
  discount?: string;
  method: string;
  reference: string | null;
  paid_on: string;
  status: 'pending' | 'verified' | 'rejected';
  reverses_payment_id: string | null;
  is_reversal: boolean;
  review_note: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  submitted_by_name: string | null;
  created_at: string;
  has_evidence: boolean;
}

interface InvoiceRow {
  id: string;
  company_id: string;
  company_name: string;
  invoice_no: string;
  branch_name: string | null;
  branch_code: string | null;
  plan_name: string;
  duration_months: number;
  amount: string;
  adjustment: string;
  period_from: string;
  period_to: string;
  due_date: string;
  status: string;
  paid_amount: string;
  outstanding: string;
}

interface PaymentsSummary {
  pending: number | string;
  verified_month_amount: number | string;
  rejected: number | string;
  overdue_count: number | string;
  overdue_amount: number | string;
}

interface CompanyRow {
  id: string;
  name: string;
  code?: string | null;
  status: string;
}

const METHODS: { value: string; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'jazzcash', label: 'JazzCash' },
  { value: 'easypaisa', label: 'EasyPaisa' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
];
const methodLabel = (m: string) => METHODS.find((x) => x.value === m)?.label ?? m;

const controlStyle: React.CSSProperties = {
  padding: '0.55rem 0.7rem',
  border: '1px solid var(--gv-line)',
  borderRadius: 'var(--gv-radius)',
  fontSize: '1rem',
  width: '100%',
  background: 'var(--gv-surface)',
  color: 'var(--gv-ink)',
};

function fmtMoney(v: string | number) {
  const n = Number(v);
  return Number.isFinite(n) ? `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}` : String(v);
}
function fmtDate(v: string | null | undefined) {
  if (!v) return '—';
  const d = new Date(`${String(v).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' });
}
function today(): string {
  return new Date().toISOString().slice(0, 10);
}
function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function isThisMonth(iso: string | null, dateOnly: string): boolean {
  const d = iso ? new Date(iso) : new Date(`${dateOnly.slice(0, 10)}T00:00:00`);
  const now = new Date();
  return !Number.isNaN(d.getTime()) && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

interface EvidenceView {
  paymentId: string;
  url: string;
  mimeType: string;
  fileName: string;
}

// SaaS Admin — subscription payments (spec section 16.4, adoption A6):
// the approval queue, recording already-verified payments, and the full
// ledger. Approving settles the invoice; the period extends only when the
// invoice is paid in full, and the API returns the new period end so the
// operator sees exactly what the customer got.
export default function AdminPaymentsPage() {
  const [queue, setQueue] = useState<PaymentRow[] | null>(null);
  const [ledger, setLedger] = useState<PaymentRow[] | null>(null);
  // Unfiltered sets for the summary strip: the ledger above is
  // server-filtered, so whole-set figures need their own load.
  const [summaryLedger, setSummaryLedger] = useState<PaymentRow[] | null>(null);
  const [summaryInvoices, setSummaryInvoices] = useState<InvoiceRow[] | null>(null);
  const [summaryFailed, setSummaryFailed] = useState(false);
  const [agg, setAgg] = useState<PaymentsSummary | null>(null);
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tab, setTab] = useState<RecordTabKey>('existing');

  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const [evidence, setEvidence] = useState<EvidenceView | null>(null);
  const [evidenceLoadingId, setEvidenceLoadingId] = useState<string | null>(null);
  const [evidenceError, setEvidenceError] = useState<{ id: string; message: string } | null>(null);

  // Record-verified-payment form
  const [recCompanyId, setRecCompanyId] = useState('');
  const [recInvoices, setRecInvoices] = useState<InvoiceRow[]>([]);
  const [recInvoiceId, setRecInvoiceId] = useState('');
  const [recInvoicesLoading, setRecInvoicesLoading] = useState(false);
  // Discount (whole rupees, 0..Amount). Amount itself is locked to the
  // selected invoice's outstanding balance and derived below — it is
  // never typed and never sent; the server re-derives it (20 Dec 2026).
  const [recDiscount, setRecDiscount] = useState('0');
  const [recMethod, setRecMethod] = useState('bank_transfer');
  const [recReference, setRecReference] = useState('');
  const [recPaidOn, setRecPaidOn] = useState(today());
  const [recording, setRecording] = useState(false);
  const [recCompanyInvalid, setRecCompanyInvalid] = useState(false);
  const [recInvoiceInvalid, setRecInvoiceInvalid] = useState(false);

  // Ledger filters
  const [fCompanyId, setFCompanyId] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fMethod, setFMethod] = useState('');
  const [fFrom, setFFrom] = useState('');
  const [fTo, setFTo] = useState('');

  const loadQueue = useCallback(async () => {
    try {
      setQueue(await api<PaymentRow[]>('/admin/payments/queue'));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  const loadLedger = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (fCompanyId) params.set('companyId', fCompanyId);
      if (fStatus) params.set('status', fStatus);
      if (fMethod) params.set('method', fMethod);
      if (fFrom) params.set('from', fFrom);
      if (fTo) params.set('to', fTo);
      const qs = params.toString();
      setLedger(await api<PaymentRow[]>(`/admin/payments${qs ? `?${qs}` : ''}`));
    } catch (err: any) {
      setError(err.message);
    }
  }, [fCompanyId, fStatus, fMethod, fFrom, fTo]);

  const loadSummary = useCallback(async () => {
    // Server aggregate first; on failure fall back to computing the
    // figures from unfiltered ledger + invoice loads, as before.
    try {
      setAgg(await api<PaymentsSummary>('/admin/payments/summary'));
      setSummaryFailed(false);
      return;
    } catch { setAgg(null); }
    try {
      const [payments, invoices] = await Promise.all([
        api<PaymentRow[]>('/admin/payments'),
        api<InvoiceRow[]>('/admin/invoices'),
      ]);
      setSummaryLedger(payments);
      setSummaryInvoices(invoices);
      setSummaryFailed(false);
    } catch {
      setSummaryFailed(true);
    }
  }, []);

  useEffect(() => { loadQueue(); }, [loadQueue]);
  useEffect(() => { void loadSummary(); }, [loadSummary]);
  useEffect(() => { loadLedger(); }, [loadLedger]);
  useEffect(() => {
    api<CompanyRow[]>('/admin/companies')
      .then(setCompanies)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!recCompanyId) {
      setRecInvoices([]);
      setRecInvoiceId('');
      setRecDiscount('0');
      return;
    }
    let live = true;
    setRecInvoicesLoading(true);
    api<InvoiceRow[]>(`/admin/invoices?companyId=${recCompanyId}`)
      .then((rows) => {
        if (!live) return;
        const payable = rows.filter((r) => ['unpaid', 'part_paid', 'overdue'].includes(r.status));
        setRecInvoices(payable);
        setRecInvoiceId(payable[0]?.id ?? '');
        setRecDiscount('0');
      })
      .catch((err: any) => { if (live) setError(err.message); })
      .finally(() => { if (live) setRecInvoicesLoading(false); });
    return () => { live = false; };
  }, [recCompanyId]);

  function pickRecordInvoice(invoiceId: string) {
    setRecInvoiceId(invoiceId);
    setRecDiscount('0');
  }

  // Locked Amount = selected invoice outstanding (package/invoice
  // amount + adjustment − already paid), whole rupees. Payable =
  // Amount − Discount. Both are shown read-only; only Discount is typed.
  const recInvoice = recInvoices.find((r) => r.id === recInvoiceId) ?? null;
  const recAmountNum = recInvoice ? Number(recInvoice.outstanding) : null;
  const recAmountText = recInvoice
    ? String(recInvoice.outstanding).replace(/\.0+$/, '')
    : '';
  const recDiscountNum = recDiscount.trim() === '' ? 0 : Number(recDiscount);
  const recPayableNum =
    recAmountNum !== null && Number.isFinite(recAmountNum) && Number.isFinite(recDiscountNum)
      ? recAmountNum - recDiscountNum
      : null;

  async function approve(p: PaymentRow) {
    setBusyId(p.id);
    setError('');
    setNotice('');
    try {
      const res = await api<{ extended: boolean; newPeriodEnd: string | null }>(`/admin/payments/${p.id}/approve`, { method: 'POST' });
      setNotice(
        res.newPeriodEnd
          ? `Payment approved for ${p.company_name}. Invoice ${p.invoice_no} is paid in full — the subscription now runs until ${fmtDate(res.newPeriodEnd)}.`
          : `Payment of ${fmtMoney(p.amount)} approved for ${p.company_name} and settled against invoice ${p.invoice_no}.`,
      );
      setDetails(null);
      await Promise.all([loadQueue(), loadLedger(), loadSummary()]);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId(null);
      setApprovingId(null);
    }
  }

  async function reject(p: PaymentRow) {
    if (!rejectReason.trim()) return;
    setBusyId(p.id);
    setError('');
    setNotice('');
    try {
      await api(`/admin/payments/${p.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: rejectReason.trim() }) });
      setNotice(`Payment from ${p.company_name} rejected. The invoice and subscription were not changed.`);
      setRejectingId(null);
      setRejectReason('');
      setDetails(null);
      await Promise.all([loadQueue(), loadLedger(), loadSummary()]);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function reverse(p: PaymentRow) {
    if (!reverseReason.trim()) return;
    setBusyId(p.id);
    setError('');
    setNotice('');
    try {
      const res = await api<{ periodRolledBack: boolean }>(`/admin/payments/${p.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason.trim() }),
      });
      setNotice(
        `Payment of ${fmtMoney(p.amount)} from ${p.company_name} reversed with a correcting entry.` +
          (res.periodRolledBack ? ' The subscription period was rolled back by the invoice term.' : ''),
      );
      setReversingId(null);
      setReverseReason('');
      setDetails(null);
      await Promise.all([loadLedger(), loadSummary()]);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function viewEvidence(p: PaymentRow) {
    if (evidence?.paymentId === p.id) {
      setEvidence(null);
      return;
    }
    setEvidenceLoadingId(p.id);
    setEvidenceError(null);
    try {
      const rows = await api<any[]>(`/attachments?entityTable=subscription_payments&entityId=${p.id}`);
      if (!rows[0]) {
        setEvidenceError({ id: p.id, message: 'No evidence file could be loaded for this payment.' });
        return;
      }
      const res = await fetch(`${API_URL}/api/attachments/${rows[0].id}/file`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) throw new Error(`Could not load the evidence file (${res.status})`);
      const blob = await res.blob();
      setEvidence({
        paymentId: p.id,
        url: URL.createObjectURL(blob),
        mimeType: rows[0].mime_type ?? blob.type,
        fileName: rows[0].file_name ?? 'evidence',
      });
    } catch (err: any) {
      setEvidenceError({ id: p.id, message: err.message });
    } finally {
      setEvidenceLoadingId(null);
    }
  }

  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    setError('');
    setNotice('');
    if (recCompanyInvalid || !recCompanyId) { setError('Select a company from the list.'); return; }
    if (recInvoiceInvalid || !recInvoiceId || !recInvoice) { setError('Select an invoice from the list.'); return; }
    if (recAmountNum === null || !Number.isFinite(recAmountNum) || recAmountNum <= 0) {
      setError('This invoice has no outstanding amount to pay.');
      return;
    }
    if (!Number.isInteger(recDiscountNum) || recDiscountNum < 0) {
      setError('Discount must be a whole number of rupees, 0 or more.');
      return;
    }
    if (recDiscountNum > recAmountNum) {
      setError(`Discount cannot be more than the Amount (${fmtMoney(recAmountNum)}).`);
      return;
    }
    setRecording(true);
    try {
      // Amount is locked and derived on the server from the invoice;
      // only the discount is sent. Payable = Amount − Discount.
      const res = await api<{ newPeriodEnd: string | null; amount: string; discount: string; payable: string }>('/admin/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: recInvoiceId,
          discount: recDiscountNum,
          method: recMethod,
          reference: recReference.trim() || undefined,
          paidOn: recPaidOn || undefined,
        }),
      });
      setNotice(
        `Verified payment of ${fmtMoney(res.payable)} recorded against invoice ${recInvoice.invoice_no}` +
          (Number(res.discount) > 0 ? ` (Amount ${fmtMoney(res.amount)} − Discount ${fmtMoney(res.discount)})` : '') +
          '.' +
          (res.newPeriodEnd ? ` The subscription now runs until ${fmtDate(res.newPeriodEnd)}.` : ''),
      );
      setRecReference('');
      setRecDiscount('0');
      await Promise.all([loadLedger(), loadSummary()]);
      if (recCompanyId) {
        const rows = await api<InvoiceRow[]>(`/admin/invoices?companyId=${recCompanyId}`);
        const payable = rows.filter((r) => ['unpaid', 'part_paid', 'overdue'].includes(r.status));
        setRecInvoices(payable);
        if (!payable.some((r) => r.id === recInvoiceId)) {
          setRecInvoiceId(payable[0]?.id ?? '');
        }
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRecording(false);
    }
  }

  // Summary figures (whole set, from the unfiltered loads above).
  // Verified-this-month nets reversals in: a reversal is a negative
  // verified row reviewed the day it is recorded.
  const summaryPayments = summaryLedger ?? [];
  const verifiedThisMonth = summaryPayments
    .filter((p) => p.status === 'verified' && isThisMonth(p.reviewed_at, p.paid_on))
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const overdueInvoices = (summaryInvoices ?? []).filter((i) =>
    ['unpaid', 'part_paid', 'overdue'].includes(i.status)
    && Number(i.outstanding) > 0
    && String(i.due_date).slice(0, 10) < localToday());
  const overdueTotal = overdueInvoices.reduce((sum, i) => sum + (Number(i.outstanding) || 0), 0);
  const pickStatus = (status: 'pending' | 'rejected') =>
    setFStatus((current) => (current === status ? '' : status));

  const paymentText = (p: PaymentRow) => [
    p.company_name, p.branch_name ?? '', p.branch_code ?? '', p.invoice_no, fmtMoney(p.amount), fmtMoney(p.discount ?? 0), methodLabel(p.method), p.reference ?? '',
    fmtDate(p.paid_on), p.status, p.is_reversal ? 'reversal' : '', p.review_note ?? '',
  ].join(' ');
  const queuePager = useRecordPager(queue ?? [], paymentText);
  const ledgerPager = useRecordPager(ledger ?? [], paymentText);

  const statusBadge = (p: PaymentRow) =>
    p.status === 'verified' ? <ToneBadge tone="ok">Verified</ToneBadge> : p.status === 'rejected' ? <ToneBadge tone="danger">Rejected</ToneBadge> : <ToneBadge tone="muted">Pending</ToneBadge>;

  // Which table the Details pop-up was opened from decides its footer
  // actions (queue: Approve/Reject; ledger: Reverse).
  const [details, setDetails] = useState<{ id: string; source: 'queue' | 'ledger' } | null>(null);

  const approving = queue?.find((p) => p.id === approvingId) ?? null;

  const paymentDetails = (p: PaymentRow) => (
    <div>
      <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
        <span><span className="gv-muted">Company: </span>{p.company_name}</span>
        <span><span className="gv-muted">Branch: </span>{p.branch_name ? `${p.branch_name}${p.branch_code ? ` (${p.branch_code})` : ''}` : 'Company-level'}</span>
        <span><span className="gv-muted">Invoice: </span>{p.invoice_no}</span>
        <span><span className="gv-muted">Amount: </span>{fmtMoney(p.amount)}{p.is_reversal ? ' (reversal)' : ''}</span>
        {Number(p.discount ?? 0) !== 0 && (
          <span><span className="gv-muted">Discount: </span>{fmtMoney(p.discount ?? 0)}</span>
        )}
        <span><span className="gv-muted">Method: </span>{methodLabel(p.method)}</span>
        {p.reference && <span><span className="gv-muted">Reference: </span>{p.reference}</span>}
        <span><span className="gv-muted">Paid on: </span>{fmtDate(p.paid_on)}</span>
        <span><span className="gv-muted">Status: </span>{p.status === 'verified' ? 'Verified' : p.status === 'rejected' ? 'Rejected' : 'Pending'}</span>
        {p.submitted_by_name && <span><span className="gv-muted">Submitted by: </span>{p.submitted_by_name}</span>}
        {p.reviewed_by_name && (
          <span><span className="gv-muted">{p.status === 'rejected' ? 'Rejected by: ' : 'Verified by: '}</span>{p.reviewed_by_name}{p.reviewed_at ? ` · ${new Date(p.reviewed_at).toLocaleString()}` : ''}</span>
        )}
        {p.review_note && <span><span className="gv-muted">Review note: </span>{p.review_note}</span>}
        <span><span className="gv-muted">Evidence: </span>{p.has_evidence ? 'Attached' : 'No evidence attached'}</span>
      </div>
      {!p.has_evidence && p.status === 'pending' && (
        <p style={{ color: 'var(--gv-danger)', margin: '0.6rem 0 0' }}>
          No evidence attached — there is no receipt or screenshot on file for this payment. Approval is still
          allowed, but consider asking the company to attach proof first.
        </p>
      )}
      {p.has_evidence && (
        <div style={{ marginTop: '0.6rem' }}>
          <button type="button" className="gv-btn-secondary" onClick={() => viewEvidence(p)} disabled={evidenceLoadingId === p.id}>
            {evidenceLoadingId === p.id ? <><VaultWheel size="sm" /> Loading…</> : evidence?.paymentId === p.id ? 'Hide evidence' : 'View evidence'}
          </button>
        </div>
      )}
      {evidenceError?.id === p.id && <p className="gv-error" style={{ margin: '0.6rem 0 0' }}>{evidenceError.message}</p>}
      {evidence?.paymentId === p.id && (
        <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
          {evidence.mimeType.startsWith('image/') ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={evidence.url} alt={evidence.fileName} style={{ maxWidth: 'min(32rem, 100%)', borderRadius: 'var(--gv-radius)', border: '1px solid var(--gv-line)' }} />
          ) : (
            <a href={evidence.url} target="_blank" rel="noreferrer">{evidence.fileName} — open file</a>
          )}
        </div>
      )}
    </div>
  );

  const paymentColumns: ListColumn<PaymentRow>[] = [
    { header: 'Payment', value: (p) => `Invoice ${p.invoice_no} — ${p.company_name}${p.branch_name ? ` · ${p.branch_name}` : ''}`, width: 40 },
    { header: 'Status', value: (p) => `${p.status.charAt(0).toUpperCase() + p.status.slice(1)}${p.is_reversal ? ' (reversal)' : ''}`, width: 18 },
    { header: 'Amount', value: (p) => Number(p.amount), kind: 'money', total: true, width: 16 },
    { header: 'Discount', value: (p) => Number(p.discount ?? 0), kind: 'money', total: true, width: 16 },
    { header: 'Method', value: (p) => `${methodLabel(p.method)}${p.reference ? ` — ${p.reference}` : ''}`, width: 28 },
    { header: 'Paid on', value: (p) => p.paid_on, kind: 'date', width: 16 },
  ];

  const paymentHead = (
    <thead>
      <tr><th>Payment</th><th>Status</th><th>Amount</th><th>Method</th><th>Paid on</th><th>Action</th></tr>
    </thead>
  );

  const paymentCells = (p: PaymentRow) => (
    <>
      <td>
        <strong>Invoice {p.invoice_no}</strong>
        <div className="gv-muted">{p.company_name}{p.branch_name ? ` · ${p.branch_name}` : ''}</div>
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {statusBadge(p)}
        {p.review_note && p.status === 'rejected' && <div className="gv-muted">{p.review_note}</div>}
      </td>
      <td className="gv-num">
        {fmtMoney(p.amount)}{p.is_reversal ? ' (reversal)' : ''}
        {Number(p.discount ?? 0) !== 0 && <div className="gv-muted">Discount {fmtMoney(p.discount ?? 0)}</div>}
      </td>
      <td>{methodLabel(p.method)}{p.reference ? <span className="gv-muted"> — {p.reference}</span> : null}</td>
      <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(p.paid_on)}</td>
    </>
  );

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  const queueActions = (p: PaymentRow) => (
    <>
      <ActionButton action="approve" disabled={busyId === p.id} onClick={() => setApprovingId(p.id)}>
        Approve
      </ActionButton>
      <ActionButton
        action="reject"
        onClick={() => {
          setRejectingId(p.id);
          setRejectReason('');
        }}
      >
        Reject
      </ActionButton>
    </>
  );

  const ledgerActions = (p: PaymentRow) => (
    <>
      {p.status === 'verified' && !p.is_reversal && (
        <ActionButton
          action="reverse"
          onClick={() => {
            setReversingId(p.id);
            setReverseReason('');
          }}
        >
          Reverse
        </ActionButton>
      )}
    </>
  );

  const detailsPayment = details
    ? [...(queue ?? []), ...(ledger ?? [])].find((p) => p.id === details.id) ?? null
    : null;

  return (
    <div>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        The subscription period extends only when an invoice is paid in full.
      </p>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel="Create New Payment"
        existingLabel={`Existing Payments${ledger ? ` (${ledger.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'existing' && (
      <>
      {!summaryFailed && (
        <SummaryStrip
          loading={!agg && (summaryLedger === null || summaryInvoices === null)}
          items={[
            { label: 'Pending review', value: agg ? Number(agg.pending) || 0 : summaryPayments.filter((p) => p.status === 'pending').length, tone: 'verify', onClick: () => pickStatus('pending'), active: fStatus === 'pending' },
            { label: 'Verified this month', value: fmtMoney(agg ? agg.verified_month_amount : verifiedThisMonth), tone: 'approve' },
            { label: 'Rejected', value: agg ? Number(agg.rejected) || 0 : summaryPayments.filter((p) => p.status === 'rejected').length, tone: 'reject', onClick: () => pickStatus('rejected'), active: fStatus === 'rejected' },
            { label: 'Overdue invoices', value: agg ? `${Number(agg.overdue_count) || 0} · ${fmtMoney(agg.overdue_amount)}` : `${overdueInvoices.length} · ${fmtMoney(overdueTotal)}`, tone: 'cancelSubscription' },
          ]}
        />
      )}
      <h3>Approval queue</h3>
      {!queue && <ListLoading />}
      {queue && queue.length === 0 && <ListEmpty>No payments are waiting for verification.</ListEmpty>}
      {queue && queue.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={queuePager} noun="payments in queue" />
          </div>
          <ListExportButtons
            title="Payments — Approval Queue"
            rows={queuePager.filteredRows}
            criteria={[
              'Status: Pending',
              queuePager.query && `Search: "${queuePager.query}"`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={paymentColumns}
          />
        </div>
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            {paymentHead}
            <tbody>
              {queuePager.pageRows.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    {paymentCells(p)}
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {rejectingId === p.id ? (
                        <InlineDeleteConfirm
                          impact={`Rejecting the ${fmtMoney(p.amount)} payment from ${p.company_name} (invoice ${p.invoice_no}) leaves the invoice and subscription unchanged. The company sees the reason.`}
                          reason={rejectReason}
                          onReasonChange={setRejectReason}
                          onConfirm={() => void reject(p)}
                          onCancel={() => { setRejectingId(null); setRejectReason(''); }}
                          busy={busyId === p.id}
                          confirmLabel="Confirm reject"
                          busyLabel="Rejecting…"
                          reasonLabel="Reason for rejecting this payment"
                          reasonPlaceholder="e.g. Screenshot is unreadable — please re-send"
                        />
                      ) : (
                        <>
                          <ActionButton action="details" onClick={() => setDetails({ id: p.id, source: 'queue' })}>
                            Details
                          </ActionButton>
                          {queueActions(p)}
                        </>
                      )}
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      </>
      )}
      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.5rem' }}>
        <p className="gv-muted" style={{ marginTop: 0 }}>
          Recorded as verified; settles the invoice immediately.
        </p>
        <form onSubmit={recordPayment} noValidate>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Company</label>
              <SearchSelect
                ariaLabel="Company"
                placeholder="Select a company…"
                emptyText="No company found"
                value={recCompanyId}
                options={companies.map((c) => ({ id: c.id, label: c.code ? `${c.code} - ${c.name}` : c.name, searchText: `${c.code ?? ''} ${c.name}` }))}
                onChange={setRecCompanyId}
                onInvalidChange={setRecCompanyInvalid}
              />
            </div>
            <div className="gv-field">
              <label>Invoice</label>
              <SearchSelect
                ariaLabel="Invoice" disabled={!recCompanyId} loading={recInvoicesLoading}
                placeholder={recCompanyId ? (recInvoices.length ? 'Select an invoice…' : 'No unpaid invoices') : 'Select a company first'}
                emptyText={recCompanyId ? 'No invoice found' : 'Select a company first'}
                value={recInvoiceId}
                options={recInvoices.map((inv) => ({
                  id: inv.id,
                  label: `${inv.invoice_no}${inv.branch_name ? ` — ${inv.branch_code ? `${inv.branch_code} - ` : ''}${inv.branch_name}` : ''} — ${inv.plan_name} — outstanding ${fmtMoney(inv.outstanding)}`,
                  searchText: `${inv.invoice_no} ${inv.branch_code ?? ''} ${inv.branch_name ?? ''} ${inv.plan_name} ${inv.outstanding}`,
                }))}
                onChange={pickRecordInvoice}
                onInvalidChange={setRecInvoiceInvalid}
              />
            </div>
            <div className="gv-field">
              <label>Amount (Rs)</label>
              <NumericInput
                kind="amount" label="Amount (Rs)" readOnly aria-readonly="true"
                placeholder="Select an invoice"
                value={recAmountText} onChange={() => undefined}
              />
            </div>
            <div className="gv-field">
              <label>Discount (Rs)</label>
              <NumericInput
                kind="amount" label="Discount (Rs)" min="0"
                maxValue={recAmountNum !== null && Number.isFinite(recAmountNum) ? recAmountNum : undefined}
                disabled={!recInvoice}
                value={recDiscount} onChange={(e) => setRecDiscount(e.target.value)}
              />
            </div>
            <div className="gv-field">
              <label>Payable (Rs)</label>
              <NumericInput
                kind="amount" label="Payable (Rs)" readOnly aria-readonly="true"
                placeholder="—"
                value={recPayableNum !== null && recPayableNum >= 0 ? String(recPayableNum) : ''}
                onChange={() => undefined}
              />
            </div>
            <div className="gv-field">
              <label>Method</label>
              <select value={recMethod} onChange={(e) => setRecMethod(e.target.value)} style={controlStyle}>
                {METHODS.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>
            <div className="gv-field">
              <label>Reference (optional)</label>
              <input value={recReference} onChange={(e) => setRecReference(e.target.value)} placeholder="Bank / wallet transaction id" />
            </div>
            <div className="gv-field">
              <label>Paid on</label>
              <input required type="date" value={recPaidOn} onChange={(e) => setRecPaidOn(e.target.value)} />
            </div>
          </div>
          <button className="gv-btn" type="submit" disabled={recording || !recInvoiceId || recCompanyInvalid || recInvoiceInvalid} style={{ width: 'auto' }}>
            {recording ? <><VaultWheel size="sm" /> Recording…</> : 'Record verified payment'}
          </button>
        </form>
      </div>
      )}

      {tab === 'existing' && (
      <>
      <h3>Payment ledger</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem', marginBottom: '0.75rem' }}>
        <div className="gv-field">
          <label>Company</label>
          <SearchSelect
            ariaLabel="Company"
            placeholder="All companies"
            emptyText="No company found"
            value={fCompanyId}
            options={companies.map((c) => ({ id: c.id, label: c.code ? `${c.code} - ${c.name}` : c.name, searchText: `${c.code ?? ''} ${c.name}` }))}
            onChange={setFCompanyId}
          />
        </div>
        <div className="gv-field">
          <label>Status</label>
          <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={controlStyle}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="verified">Verified</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
        <div className="gv-field">
          <label>Method</label>
          <select value={fMethod} onChange={(e) => setFMethod(e.target.value)} style={controlStyle}>
            <option value="">All methods</option>
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        </div>
        <div className="gv-field">
          <label>Paid from</label>
          <input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} />
        </div>
        <div className="gv-field">
          <label>Paid to</label>
          <input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} />
        </div>
      </div>

      {!ledger && <ListLoading />}
      {ledger && ledger.length === 0 && <ListEmpty>No payments match these filters.</ListEmpty>}
      {ledger && ledger.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={ledgerPager} noun="payments" />
          </div>
          <ListExportButtons
            title="Payment Ledger"
            rows={ledgerPager.filteredRows}
            criteria={[
              ledgerPager.query && `Search: "${ledgerPager.query}"`,
              fCompanyId && `Company: ${companies.find((c) => c.id === fCompanyId)?.name ?? fCompanyId}`,
              fStatus && `Status: ${fStatus.charAt(0).toUpperCase() + fStatus.slice(1)}`,
              fMethod && `Method: ${methodLabel(fMethod)}`,
              fFrom && `Paid from: ${fFrom}`,
              fTo && `Paid to: ${fTo}`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={paymentColumns}
          />
        </div>
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            {paymentHead}
            <tbody>
              {ledgerPager.pageRows.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    {paymentCells(p)}
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {reversingId === p.id ? (
                        <InlineDeleteConfirm
                          impact={`Reversing the ${fmtMoney(p.amount)} payment from ${p.company_name} (invoice ${p.invoice_no}) posts a correcting entry. If the invoice drops out of fully-paid, the subscription period is rolled back by the invoice term.`}
                          reason={reverseReason}
                          onReasonChange={setReverseReason}
                          onConfirm={() => void reverse(p)}
                          onCancel={() => { setReversingId(null); setReverseReason(''); }}
                          busy={busyId === p.id}
                          confirmLabel="Confirm reversal"
                          busyLabel="Reversing…"
                          reasonLabel="Reason for reversing this payment"
                          reasonPlaceholder="e.g. Payment bounced / recorded against the wrong invoice"
                        />
                      ) : (
                        <>
                          <ActionButton action="details" onClick={() => setDetails({ id: p.id, source: 'ledger' })}>
                            Details
                          </ActionButton>
                          {ledgerActions(p)}
                        </>
                      )}
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      </>
      )}

      {approving && (
        <ConfirmAction
          title="Approve payment"
          impact={`Approving the ${fmtMoney(approving.amount)} payment from ${approving.company_name} (invoice ${approving.invoice_no}, ${methodLabel(approving.method)}) settles it against the invoice. The subscription period extends only if the invoice is then paid in full.${approving.has_evidence ? '' : ' No evidence is attached to this payment.'}`}
          confirmLabel="Confirm approve"
          busyLabel="Approving…"
          busy={busyId === approving.id}
          onConfirm={() => void approve(approving)}
          onCancel={() => setApprovingId(null)}
        />
      )}
      {details && detailsPayment && (
        <DetailsDialog
          title={`Invoice ${detailsPayment.invoice_no}`}
          badge={statusBadge(detailsPayment)}
          onClose={() => setDetails(null)}
          actions={details.source === 'queue' ? queueActions(detailsPayment) : ledgerActions(detailsPayment)}
        >
          {paymentDetails(detailsPayment)}
        </DetailsDialog>
      )}
    </div>
  );
}
