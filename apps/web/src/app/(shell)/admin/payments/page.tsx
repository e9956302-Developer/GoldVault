'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

interface PaymentRow {
  id: string;
  invoice_id: string;
  company_id: string;
  company_name: string;
  invoice_no: string;
  amount: string;
  method: string;
  reference: string | null;
  paid_on: string;
  status: 'pending' | 'verified' | 'rejected';
  reverses_payment_id: string | null;
  is_reversal: boolean;
  review_note: string | null;
  created_at: string;
  has_evidence: boolean;
}

interface InvoiceRow {
  id: string;
  company_id: string;
  company_name: string;
  invoice_no: string;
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

interface CompanyRow {
  id: string;
  name: string;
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

function Badge({ children, tone }: { children: React.ReactNode; tone: 'ok' | 'muted' | 'danger' }) {
  const color = tone === 'ok' ? 'var(--gv-accent)' : tone === 'danger' ? 'var(--gv-danger)' : 'var(--gv-muted)';
  return (
    <span
      style={{
        color,
        border: `1px solid ${color}`,
        borderRadius: '999rem',
        padding: '0.12rem 0.55rem',
        fontSize: '0.8rem',
        lineHeight: 1.3,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

function fmtMoney(v: string | number) {
  const n = Number(v);
  return Number.isFinite(n) ? `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : String(v);
}
function fmtDate(v: string | null | undefined) {
  if (!v) return '—';
  const d = new Date(`${String(v).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' });
}
function today(): string {
  return new Date().toISOString().slice(0, 10);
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
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tab, setTab] = useState<RecordTabKey>('existing');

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
  const [recAmount, setRecAmount] = useState('');
  const [recMethod, setRecMethod] = useState('bank_transfer');
  const [recReference, setRecReference] = useState('');
  const [recPaidOn, setRecPaidOn] = useState(today());
  const [recording, setRecording] = useState(false);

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

  useEffect(() => { loadQueue(); }, [loadQueue]);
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
      return;
    }
    api<InvoiceRow[]>(`/admin/invoices?companyId=${recCompanyId}`)
      .then((rows) => {
        const payable = rows.filter((r) => ['unpaid', 'part_paid', 'overdue'].includes(r.status));
        setRecInvoices(payable);
        setRecInvoiceId(payable[0]?.id ?? '');
        setRecAmount(payable[0] ? String(Math.max(Number(payable[0].outstanding), 0)) : '');
      })
      .catch((err: any) => setError(err.message));
  }, [recCompanyId]);

  function pickRecordInvoice(invoiceId: string) {
    setRecInvoiceId(invoiceId);
    const inv = recInvoices.find((r) => r.id === invoiceId);
    if (inv) setRecAmount(String(Math.max(Number(inv.outstanding), 0)));
  }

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
      await Promise.all([loadQueue(), loadLedger()]);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId(null);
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
      await Promise.all([loadQueue(), loadLedger()]);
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
      await loadLedger();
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
    setError('');
    setNotice('');
    const amount = Number(recAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Payment amount must be greater than zero.');
      return;
    }
    setRecording(true);
    try {
      const res = await api<{ newPeriodEnd: string | null }>('/admin/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: recInvoiceId,
          amount: Number(recAmount),
          method: recMethod,
          reference: recReference.trim() || undefined,
          paidOn: recPaidOn || undefined,
        }),
      });
      const inv = recInvoices.find((r) => r.id === recInvoiceId);
      setNotice(
        `Verified payment of ${fmtMoney(recAmount)} recorded${inv ? ` against invoice ${inv.invoice_no}` : ''}.` +
          (res.newPeriodEnd ? ` The subscription now runs until ${fmtDate(res.newPeriodEnd)}.` : ''),
      );
      setRecReference('');
      await loadLedger();
      if (recCompanyId) {
        const rows = await api<InvoiceRow[]>(`/admin/invoices?companyId=${recCompanyId}`);
        const payable = rows.filter((r) => ['unpaid', 'part_paid', 'overdue'].includes(r.status));
        setRecInvoices(payable);
        if (!payable.some((r) => r.id === recInvoiceId)) {
          setRecInvoiceId(payable[0]?.id ?? '');
          setRecAmount(payable[0] ? String(Math.max(Number(payable[0].outstanding), 0)) : '');
        }
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRecording(false);
    }
  }

  const paymentText = (p: PaymentRow) => [
    p.company_name, p.invoice_no, fmtMoney(p.amount), methodLabel(p.method), p.reference ?? '',
    fmtDate(p.paid_on), p.status, p.is_reversal ? 'reversal' : '', p.review_note ?? '',
  ].join(' ');
  const queuePager = useRecordPager(queue ?? [], paymentText);
  const ledgerPager = useRecordPager(ledger ?? [], paymentText);

  const statusBadge = (p: PaymentRow) =>
    p.status === 'verified' ? <Badge tone="ok">Verified</Badge> : p.status === 'rejected' ? <Badge tone="danger">Rejected</Badge> : <Badge tone="muted">Pending</Badge>;

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Subscription Payments</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        The subscription period extends only when an invoice is paid in full.
      </p>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Payment"
        existingLabel={`Existing Payments${ledger ? ` (${ledger.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'existing' && (
      <>
      <h3>Approval queue</h3>
      {!queue && <p className="gv-muted">Loading…</p>}
      {queue && queue.length === 0 && <p className="gv-muted">No payments are waiting for verification.</p>}
      {queue && queue.length > 0 && <RecordPagerBar pager={queuePager} noun="payments in queue" />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
        {queuePager.pageRows.map((p) => (
          <div key={p.id} className="gv-card" style={{ padding: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
              <strong>{p.company_name}</strong>
              <span>{fmtMoney(p.amount)}</span>
              <span className="gv-muted">Invoice {p.invoice_no}</span>
              <span className="gv-muted">{methodLabel(p.method)}{p.reference ? ` — ${p.reference}` : ''}</span>
              <span className="gv-muted">Paid {fmtDate(p.paid_on)}</span>
              <span style={{ flex: 1 }} />
              {p.has_evidence ? (
                <button type="button" className="gv-btn-secondary" onClick={() => viewEvidence(p)} disabled={evidenceLoadingId === p.id}>
                  {evidenceLoadingId === p.id ? 'Loading…' : evidence?.paymentId === p.id ? 'Hide evidence' : 'View evidence'}
                </button>
              ) : (
                <Badge tone="danger">No evidence attached</Badge>
              )}
              <button type="button" className="gv-btn" style={{ width: 'auto' }} onClick={() => approve(p)} disabled={busyId === p.id}>
                {busyId === p.id ? 'Working…' : 'Approve'}
              </button>
              <button
                type="button"
                className="gv-btn-secondary"
                onClick={() => {
                  setRejectingId(rejectingId === p.id ? null : p.id);
                  setRejectReason('');
                }}
              >
                {rejectingId === p.id ? 'Close reject' : 'Reject'}
              </button>
            </div>

            {!p.has_evidence && (
              <p style={{ color: 'var(--gv-danger)', margin: '0.6rem 0 0' }}>
                No evidence attached — there is no receipt or screenshot on file for this payment. Approval is still
                allowed, but consider asking the company to attach proof first.
              </p>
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

            {rejectingId === p.id && (
              <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
                <div className="gv-field" style={{ marginBottom: '0.75rem' }}>
                  <label>Reason for rejecting (the company sees this note)</label>
                  <input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Screenshot is unreadable — please re-send" />
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button type="button" className="gv-btn" style={{ width: 'auto' }} onClick={() => reject(p)} disabled={busyId === p.id || !rejectReason.trim()}>
                    {busyId === p.id ? 'Rejecting…' : 'Confirm reject'}
                  </button>
                  <button type="button" className="gv-btn-secondary" onClick={() => setRejectingId(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      </>
      )}

      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.5rem' }}>
        <p className="gv-muted" style={{ marginTop: 0 }}>
          Recorded as verified; settles the invoice immediately.
        </p>
        <form onSubmit={recordPayment}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Company</label>
              <select value={recCompanyId} onChange={(e) => setRecCompanyId(e.target.value)} style={controlStyle} required>
                <option value="">Select a company…</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="gv-field">
              <label>Invoice</label>
              <select value={recInvoiceId} onChange={(e) => pickRecordInvoice(e.target.value)} style={controlStyle} required disabled={!recCompanyId}>
                <option value="">{recCompanyId ? (recInvoices.length ? 'Select an invoice…' : 'No unpaid invoices') : 'Select a company first'}</option>
                {recInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoice_no} — {inv.plan_name} — outstanding {fmtMoney(inv.outstanding)}
                  </option>
                ))}
              </select>
            </div>
            <div className="gv-field">
              <label>Amount (Rs)</label>
              <input required type="number" min="0.01" step="0.01" value={recAmount} onChange={(e) => setRecAmount(e.target.value)} />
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
          <button className="gv-btn" type="submit" disabled={recording || !recInvoiceId} style={{ width: 'auto' }}>
            {recording ? 'Recording…' : 'Record verified payment'}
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
          <select value={fCompanyId} onChange={(e) => setFCompanyId(e.target.value)} style={controlStyle}>
            <option value="">All companies</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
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

      {!ledger && <p className="gv-muted">Loading…</p>}
      {ledger && ledger.length === 0 && <p className="gv-muted">No payments match these filters.</p>}
      {ledger && ledger.length > 0 && (
        <>
        <RecordPagerBar pager={ledgerPager} noun="payments" />
        <div style={{ overflowX: 'auto' }}>
          <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Company</th>
                <th>Invoice</th>
                <th>Amount</th>
                <th>Method</th>
                <th>Paid on</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {ledgerPager.pageRows.map((p) => (
                <tr key={p.id}>
                  <td>{p.company_name}</td>
                  <td>{p.invoice_no}</td>
                  <td className="gv-num">{fmtMoney(p.amount)}{p.is_reversal ? ' (reversal)' : ''}</td>
                  <td>{methodLabel(p.method)}{p.reference ? <span className="gv-muted"> — {p.reference}</span> : null}</td>
                  <td>{fmtDate(p.paid_on)}</td>
                  <td>
                    {statusBadge(p)}
                    {p.review_note && p.status === 'rejected' && <div className="gv-muted">{p.review_note}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {p.status === 'verified' && !p.is_reversal && (
                      <button
                        type="button"
                        className="gv-btn-secondary"
                        onClick={() => {
                          setReversingId(reversingId === p.id ? null : p.id);
                          setReverseReason('');
                        }}
                      >
                        {reversingId === p.id ? 'Close' : 'Reverse'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}
      {ledger?.filter((p) => reversingId === p.id).map((p) => (
        <div key={`rev-${p.id}`} className="gv-card" style={{ padding: '1rem', marginTop: '0.75rem' }}>
          <strong>Reverse payment of {fmtMoney(p.amount)} from {p.company_name} (invoice {p.invoice_no})</strong>
          <p className="gv-muted" style={{ margin: '0.35rem 0 0.75rem' }}>
            If the invoice drops out of fully-paid, the subscription period is rolled back by the invoice term.
          </p>
          <div className="gv-field" style={{ marginBottom: '0.75rem' }}>
            <label>Reason for reversing (required)</label>
            <input value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="e.g. Payment bounced / recorded against the wrong invoice" />
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} onClick={() => reverse(p)} disabled={busyId === p.id || !reverseReason.trim()}>
              {busyId === p.id ? 'Reversing…' : 'Confirm reversal'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => setReversingId(null)}>Cancel</button>
          </div>
        </div>
      ))}
      </>
      )}
    </div>
  );
}
