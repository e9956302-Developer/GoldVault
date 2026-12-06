'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { listAttachments, uploadAttachment } from '@/components/attachments';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';

interface BranchSub {
  id: string;
  branch_id: string;
  branch_name: string;
  branch_code: string;
  status: string;
  derived_status?: string;
  days_remaining?: number | null;
  starts_on: string;
  trial_ends_on: string | null;
  current_period_start: string;
  current_period_end: string;
  grace_ends_on: string | null;
}

interface CompanySubscription {
  id: string;
  plan_id: string | null;
  snapshot: Record<string, any>;
  starts_on: string;
  expires_on: string;
  status: string;
  trial_days: number | null;
  grace_days: number | null;
  branch_limit_override: number | null;
}

interface SubscriptionView {
  subscription: CompanySubscription | null;
  branches: BranchSub[];
}

interface InvoicePayment {
  id: string;
  amount: string;
  method: string;
  reference: string | null;
  paid_on: string;
  status: 'pending' | 'verified' | 'rejected';
  is_reversal: boolean;
  review_note: string | null;
  created_at: string;
}

interface CompanyInvoice {
  id: string;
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
  payments: InvoicePayment[];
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
function statusTone(status: string): 'ok' | 'muted' | 'danger' {
  if (status === 'paid' || status === 'active' || status === 'verified') return 'ok';
  if (status === 'overdue' || status === 'expired' || status === 'rejected' || status === 'suspended' || status === 'cancelled') return 'danger';
  return 'muted';
}
function statusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function uploadEvidence(paymentId: string, file: File) {
  return uploadAttachment('subscription_payments', paymentId, 'document', file);
}

function PaymentEvidence({ paymentId }: { paymentId: string }) {
  const [count, setCount] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const rows = await listAttachments('subscription_payments', paymentId);
      setCount(rows.length);
    } catch {
      setCount(null);
    }
  }, [paymentId]);

  useEffect(() => {
    load();
  }, [load]);

  async function doUpload() {
    if (!file) return;
    setBusy(true);
    setErr('');
    try {
      await uploadEvidence(paymentId, file);
      setFile(null);
      setFileKey((k) => k + 1);
      setOpen(false);
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="gv-muted">Evidence: {count === null ? '—' : count}</span>
      {open ? (
        <>
          <input
            key={fileKey}
            type="file"
            accept="image/*,.pdf"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            style={{ fontSize: '0.85rem' }}
          />
          <button type="button" className="gv-btn-secondary" disabled={busy || !file} onClick={doUpload}>
            {busy ? 'Uploading…' : 'Upload'}
          </button>
          <button type="button" className="gv-btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
        </>
      ) : (
        <button type="button" className="gv-btn-secondary" onClick={() => setOpen(true)}>Add evidence</button>
      )}
      {err && <span className="gv-error" style={{ margin: 0 }}>{err}</span>}
    </span>
  );
}

function InvoicePayments({ payments }: { payments: InvoicePayment[] }) {
  const pager = useRecordPager(payments, (p) => [
    p.amount, methodLabel(p.method), p.reference ?? '', p.status, fmtDate(p.paid_on),
    p.is_reversal ? 'reversal' : '', p.review_note ?? '',
  ].join(' '));
  if (payments.length === 0) return null;
  return (
    <div style={{ marginTop: '0.6rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.6rem' }}>
      <RecordPagerBar pager={pager} noun="payments" />
      {pager.pageRows.map((p) => (
        <div key={p.id} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'baseline', padding: '0.2rem 0' }}>
          <span>{fmtMoney(p.amount)}{p.is_reversal ? ' (reversal)' : ''}</span>
          <span className="gv-muted">{methodLabel(p.method)}{p.reference ? ` — ${p.reference}` : ''}</span>
          <span className="gv-muted">{fmtDate(p.paid_on)}</span>
          <Badge tone={statusTone(p.status)}>{statusLabel(p.status)}</Badge>
          {p.status === 'rejected' && p.review_note && <span className="gv-muted">Operator note: {p.review_note}</span>}
          <PaymentEvidence paymentId={p.id} />
        </div>
      ))}
    </div>
  );
}

// Company Admin — my subscription (spec section 16.3/16.4). This page is
// the renewal path: it stays reachable while the company is blocked, so it
// renders the plan state, every invoice, and a payment form per open
// invoice even when the rest of the app is locked.
export default function CompanySubscriptionPage() {
  const [view, setView] = useState<SubscriptionView | null>(null);
  const [viewError, setViewError] = useState('');
  const [invoices, setInvoices] = useState<CompanyInvoice[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [payingId, setPayingId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('bank_transfer');
  const [payReference, setPayReference] = useState('');
  const [payPaidOn, setPayPaidOn] = useState(today());
  const [payFile, setPayFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadInvoices = useCallback(async () => {
    try {
      setInvoices(await api<CompanyInvoice[]>('/company/invoices'));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    api<SubscriptionView>('/company/subscription')
      .then(setView)
      .catch((err: any) => setViewError(err.message));
    loadInvoices();
  }, [loadInvoices]);

  function openPayForm(inv: CompanyInvoice) {
    setPayingId(payingId === inv.id ? null : inv.id);
    setPayAmount(String(Math.max(Number(inv.outstanding), 0)));
    setPayMethod('bank_transfer');
    setPayReference('');
    setPayPaidOn(today());
    setPayFile(null);
    setError('');
    setNotice('');
  }

  async function submitPayment(inv: CompanyInvoice) {
    const amount = Number(payAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Payment amount must be greater than zero.');
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const payment = await api<{ id: string; status: string }>('/company/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: inv.id,
          amount: Number(payAmount),
          method: payMethod,
          reference: payReference.trim() || undefined,
          paidOn: payPaidOn || undefined,
        }),
      });
      let evidenceNote = '';
      if (payFile) {
        try {
          await uploadEvidence(payment.id, payFile);
          evidenceNote = ' Evidence attached.';
        } catch (err: any) {
          evidenceNote = ` The payment was saved, but the evidence upload failed (${err.message}) — add it from the payment's Add evidence control below.`;
        }
      }
      setNotice(
        `Payment of ${fmtMoney(payAmount)} submitted against invoice ${inv.invoice_no} — status: Pending verification.` +
          ' Your subscription is extended once the operator verifies it.' +
          evidenceNote,
      );
      setPayingId(null);
      setPayFile(null);
      await loadInvoices();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const sub = view?.subscription ?? null;
  const snapshot = (sub?.snapshot ?? {}) as Record<string, any>;
  const planName: string = snapshot.plan_name ?? snapshot.name ?? '—';
  const payable = (inv: CompanyInvoice) => ['unpaid', 'part_paid', 'overdue'].includes(inv.status);

  const branchesPager = useRecordPager(view?.branches ?? [], (b) => [
    b.branch_name, b.branch_code, statusLabel(b.derived_status ?? b.status),
    fmtDate(b.current_period_end), fmtDate(b.trial_ends_on), fmtDate(b.grace_ends_on),
  ].join(' '));
  const invoicesPager = useRecordPager(invoices ?? [], (inv) => [
    inv.invoice_no, inv.plan_name, statusLabel(inv.status), inv.amount, inv.paid_amount,
    inv.outstanding, fmtDate(inv.period_from), fmtDate(inv.period_to), fmtDate(inv.due_date),
  ].join(' '));

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>My Subscription</h1>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      {viewError && <p className="gv-error">Could not load the subscription summary: {viewError}</p>}
      {view && !sub && <p className="gv-muted">No subscription plan has been assigned to your company yet.</p>}
      {sub && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '1.1rem' }}>{planName}</strong>
            <Badge tone={statusTone(sub.status)}>{statusLabel(sub.status)}</Badge>
            <span className="gv-muted">
              {snapshot.duration_months ? `${snapshot.duration_months} month(s)` : ''}
              {snapshot.price ? ` — ${fmtMoney(snapshot.price)}` : ''}
            </span>
          </div>
          <div className="gv-muted" style={{ display: 'flex', gap: '0.75rem 1.25rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
            <span>Started {fmtDate(sub.starts_on)}</span>
            <span>Current term ends {fmtDate(sub.expires_on)}</span>
            {snapshot.branch_limit !== undefined && <span>Branches: up to {sub.branch_limit_override ?? snapshot.branch_limit}</span>}
            {snapshot.employee_limit !== undefined && snapshot.employee_limit !== null && <span>Employees: up to {snapshot.employee_limit}</span>}
            {(sub.trial_days ?? snapshot.trial_days) ? <span>Trial: {sub.trial_days ?? snapshot.trial_days} day(s)</span> : null}
            {(sub.grace_days ?? snapshot.grace_days) ? <span>Grace after expiry: {sub.grace_days ?? snapshot.grace_days} day(s)</span> : null}
          </div>

          {view.branches.length > 0 && (
            <div style={{ overflowX: 'auto', marginTop: '0.75rem' }}>
              <RecordPagerBar pager={branchesPager} noun="branches" />
              <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Status</th>
                    <th>Period ends</th>
                    <th>Days remaining</th>
                    <th>Trial ends</th>
                    <th>Grace ends</th>
                  </tr>
                </thead>
                <tbody>
                  {branchesPager.pageRows.map((b) => {
                    const st = b.derived_status ?? b.status;
                    return (
                      <tr key={b.id}>
                        <td>{b.branch_name} <span className="gv-muted">({b.branch_code})</span></td>
                        <td><Badge tone={statusTone(st)}>{statusLabel(st)}</Badge></td>
                        <td>{fmtDate(b.current_period_end)}</td>
                        <td className="gv-num">{b.days_remaining === null || b.days_remaining === undefined ? '—' : b.days_remaining}</td>
                        <td>{fmtDate(b.trial_ends_on)}</td>
                        <td>{fmtDate(b.grace_ends_on)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      )}

      <h3>Invoices</h3>
      {!invoices && <p className="gv-muted">Loading…</p>}
      {invoices && invoices.length === 0 && <p className="gv-muted">No invoices yet.</p>}
      {invoices && invoices.length > 0 && <RecordPagerBar pager={invoicesPager} noun="invoices" />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {invoicesPager.pageRows.map((inv) => {
          const due = Number(inv.amount) + Number(inv.adjustment);
          return (
            <div key={inv.id} className="gv-card" style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
                <strong>{inv.invoice_no}</strong>
                <span>{inv.plan_name}</span>
                <Badge tone={statusTone(inv.status)}>{statusLabel(inv.status)}</Badge>
                <span className="gv-muted">{fmtDate(inv.period_from)} → {fmtDate(inv.period_to)}</span>
                <span style={{ flex: 1 }} />
                {payable(inv) && (
                  <button type="button" className="gv-btn" style={{ width: 'auto' }} onClick={() => openPayForm(inv)}>
                    {payingId === inv.id ? 'Close' : 'Pay this invoice'}
                  </button>
                )}
              </div>
              <div className="gv-muted" style={{ display: 'flex', gap: '0.75rem 1.25rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                <span>Due {fmtDate(inv.due_date)}</span>
                <span>Invoice total: {fmtMoney(due)}</span>
                <span>Paid: {fmtMoney(inv.paid_amount)}</span>
                <span>Outstanding: <strong style={{ color: 'var(--gv-ink)' }}>{fmtMoney(inv.outstanding)}</strong></span>
              </div>

              <InvoicePayments payments={inv.payments} />

              {payingId === inv.id && (
                <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
                    <div className="gv-field">
                      <label>Amount (Rs)</label>
                      <input type="number" min="0.01" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                    </div>
                    <div className="gv-field">
                      <label>Method</label>
                      <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} style={controlStyle}>
                        {METHODS.map((m) => (
                          <option key={m.value} value={m.value}>{m.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="gv-field">
                      <label>Reference (optional)</label>
                      <input value={payReference} onChange={(e) => setPayReference(e.target.value)} placeholder="Bank / wallet transaction id" />
                    </div>
                    <div className="gv-field">
                      <label>Paid on</label>
                      <input type="date" value={payPaidOn} onChange={(e) => setPayPaidOn(e.target.value)} />
                    </div>
                    <div className="gv-field">
                      <label>Receipt / screenshot (optional)</label>
                      <input type="file" accept="image/*,.pdf" onChange={(e) => setPayFile(e.target.files?.[0] ?? null)} />
                    </div>
                  </div>
                  <p className="gv-muted" style={{ margin: '0 0 0.75rem' }}>
                    Recorded as <strong>Pending</strong> until the operator verifies it.
                  </p>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="gv-btn"
                      style={{ width: 'auto' }}
                      onClick={() => submitPayment(inv)}
                      disabled={submitting || !(Number(payAmount) > 0)}
                    >
                      {submitting ? 'Submitting…' : 'Submit payment'}
                    </button>
                    <button type="button" className="gv-btn-secondary" onClick={() => setPayingId(null)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
