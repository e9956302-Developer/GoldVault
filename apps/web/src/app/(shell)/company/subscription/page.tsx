'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { listAttachments, uploadAttachment } from '@/components/attachments';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, DetailsDialog, ListEmpty, ListLoading,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';
import { ListExportButtons } from '@/components/list-export-buttons';

interface BranchSub {
  id: string | null;
  plan_name?: string | null;
  snapshot?: Record<string, any> | null;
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
  defaultPlan: { id: string; name: string; duration_months: number; price: string } | null;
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
  branch_id?: string | null;
  branch_name?: string | null;
  branch_code?: string | null;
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
            {busy ? <><VaultWheel size="sm" /> Uploading…</> : 'Upload'}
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

function InvoicePayments({ payments, invoiceNo }: { payments: InvoicePayment[]; invoiceNo: string }) {
  const pager = useRecordPager(payments, (p) => [
    p.amount, methodLabel(p.method), p.reference ?? '', p.status, fmtDate(p.paid_on),
    p.is_reversal ? 'reversal' : '', p.review_note ?? '',
  ].join(' '));
  if (payments.length === 0) return null;
  return (
    <div style={{ marginTop: '0.6rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.6rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
        <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
          <RecordPagerBar pager={pager} noun="payments" />
        </div>
        <ListExportButtons
          title={`Invoice Payments \u2014 ${invoiceNo}`}
          rows={pager.filteredRows}
          criteria={[
            `Invoice: ${invoiceNo}`,
            pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
          ].filter(Boolean).join(' \u00b7 ')}
          columns={[
            { header: 'Amount', value: (p) => Number(p.amount), kind: 'money', total: true, width: 16 },
            { header: 'Reversal', value: (p) => (p.is_reversal ? 'Yes' : 'No'), width: 12 },
            { header: 'Method', value: (p) => methodLabel(p.method), width: 18 },
            { header: 'Reference', value: (p) => p.reference, width: 24 },
            { header: 'Paid on', value: (p) => p.paid_on, kind: 'date', width: 14 },
            { header: 'Status', value: (p) => statusLabel(p.status), width: 16 },
            { header: 'Operator note', value: (p) => (p.status === 'rejected' ? p.review_note : null), width: 28 },
          ]}
        />
      </div>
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

  const [branchFilter, setBranchFilter] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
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
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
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

  const payable = (inv: CompanyInvoice) => ['unpaid', 'part_paid', 'overdue'].includes(inv.status);
  const branchInvoices = (branchId: string) => (invoices ?? []).filter((inv) => inv.branch_id === branchId);
  const shownInvoices = branchFilter ? (invoices ?? []).filter((inv) => inv.branch_id === branchFilter) : (invoices ?? []);
  const filterBranch = branchFilter ? view?.branches.find((b) => b.branch_id === branchFilter) : null;

  function viewBranchInvoices(branchId: string, pay: boolean) {
    setBranchFilter(branchId);
    if (pay) {
      const first = branchInvoices(branchId).find(payable);
      if (first) { setPayingId(first.id); setPayAmount(String(Math.max(Number(first.outstanding), 0))); }
    }
    document.getElementById('gv-invoices')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const branchesPager = useRecordPager(view?.branches ?? [], (b) => [
    b.branch_name, b.branch_code, b.plan_name ?? '', statusLabel(b.derived_status ?? b.status ?? ''),
    (b.derived_status ?? b.status) === 'active' ? 'sub-active' : 'sub-not-active',
    b.days_remaining !== null && b.days_remaining !== undefined && b.days_remaining >= 0 && b.days_remaining <= 7 ? 'expiring-soon' : '',
    fmtDate(b.current_period_end), fmtDate(b.trial_ends_on), fmtDate(b.grace_ends_on),
  ].join(' '));
  const invoicesPager = useRecordPager(shownInvoices, (inv) => [
    inv.invoice_no, inv.plan_name, inv.branch_name ?? '', statusLabel(inv.status), inv.amount, inv.paid_amount,
    inv.outstanding, fmtDate(inv.period_from), fmtDate(inv.period_to), fmtDate(inv.due_date),
  ].join(' '));

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. View invoices
  // and Pay close the pop-up, then filter and scroll as before.
  function branchActions(b: BranchSub, open: CompanyInvoice[], outstanding: number) {
    return (
      <>
        <ActionButton action="viewInvoices" onClick={() => { setDetailsId(null); viewBranchInvoices(b.branch_id, false); }}>
          View invoices
        </ActionButton>
        {open.length > 0 && (
          <ActionButton action="pay" onClick={() => { setDetailsId(null); viewBranchInvoices(b.branch_id, true); }}>
            Pay {fmtMoney(outstanding)}
          </ActionButton>
        )}
      </>
    );
  }

  const branchesCriteria = branchesPager.query.trim() === 'sub-active' ? 'Status: Active'
    : branchesPager.query.trim() === 'expiring-soon' ? 'Expiring \u22647 days'
    : branchesPager.query.trim() ? `Search: "${branchesPager.query.trim()}"` : undefined;
  const invoicesCriteria = [
    filterBranch ? `Branch: ${filterBranch.branch_name} (${filterBranch.branch_code})` : '',
    invoicesPager.query.trim() ? `Search: "${invoicesPager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  const detailsBranch = detailsId ? view?.branches.find((b) => b.branch_id === detailsId) ?? null : null;
  const detailsOpen = detailsBranch ? branchInvoices(detailsBranch.branch_id).filter(payable) : [];
  const detailsOutstanding = detailsOpen.reduce((sum, inv) => sum + Number(inv.outstanding), 0);
  const detailsStatus = detailsBranch ? detailsBranch.derived_status ?? detailsBranch.status : null;

  return (
    <div>
      <ShortcutGuide variant={payingId ? 'form' : 'list'} />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      {viewError && <p className="gv-error">Could not load the subscription summary: {viewError}</p>}
      {!view && !viewError && (
        <>
          <SummaryStrip loading items={[
            { label: 'Total branches', value: 0 },
            { label: 'Active', value: 0, tone: 'activate' },
            { label: 'Expiring ≤7 days', value: 0, tone: 'suspend' },
            { label: 'Open invoices', value: 0, tone: 'viewInvoices' },
            { label: 'Outstanding', value: 'Rs 0', tone: 'pay' },
          ]} />
          <ListLoading />
        </>
      )}
      {view && (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h3>Branch subscriptions</h3>
            <span style={{ flex: 1 }} />
            <span className="gv-muted">
              Default plan for new branches:{' '}
              <strong style={{ color: 'var(--gv-ink)' }}>
                {view.defaultPlan ? `${view.defaultPlan.name} — ${fmtMoney(view.defaultPlan.price)}${view.defaultPlan.duration_months === 1 ? '/month' : view.defaultPlan.duration_months === 12 ? '/year' : ` / ${view.defaultPlan.duration_months} months`}` : 'None set'}
              </strong>
            </span>
          </div>
          <SummaryStrip
            loading={!invoices}
            items={[
              { label: 'Total branches', value: view.branches.length, onClick: () => branchesPager.setQuery(''), active: branchesPager.query === '' },
              { label: 'Active', value: view.branches.filter((b) => (b.derived_status ?? b.status) === 'active').length, tone: 'activate', onClick: () => branchesPager.setQuery('sub-active'), active: branchesPager.query === 'sub-active' },
              { label: 'Expiring ≤7 days', value: view.branches.filter((b) => b.days_remaining !== null && b.days_remaining !== undefined && b.days_remaining >= 0 && b.days_remaining <= 7).length, tone: 'suspend', onClick: () => branchesPager.setQuery('expiring-soon'), active: branchesPager.query === 'expiring-soon' },
              { label: 'Open invoices', value: (invoices ?? []).filter(payable).length, tone: 'viewInvoices', onClick: () => { setBranchFilter(null); document.getElementById('gv-invoices')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
              { label: 'Outstanding', value: fmtMoney((invoices ?? []).filter(payable).reduce((n, inv) => n + Number(inv.outstanding), 0)), tone: 'pay', onClick: () => { setBranchFilter(null); document.getElementById('gv-invoices')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
            ]}
          />
          {view.branches.length === 0 && <ListEmpty>No branches yet.</ListEmpty>}
          {view.branches.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={branchesPager} noun="branches" />
                </div>
                <ListExportButtons
                  title="Branch Subscriptions"
                  rows={branchesPager.filteredRows}
                  criteria={branchesCriteria}
                  columns={[
                    { header: 'Branch', value: (b) => `${b.branch_name} (${b.branch_code})`, width: 28 },
                    { header: 'Plan', value: (b) => (b.plan_name ? `${b.plan_name}${b.snapshot?.price !== undefined && b.snapshot?.price !== null ? ` \u2014 ${fmtMoney(b.snapshot.price)}${b.snapshot.duration_months ? ` / ${b.snapshot.duration_months} month(s)` : ''}` : ''}` : 'No plan'), width: 32 },
                    { header: 'Status', value: (b) => { const st = b.derived_status ?? b.status; return st ? statusLabel(st) : null; }, width: 16 },
                    { header: 'Period ends', value: (b) => b.current_period_end, kind: 'date', width: 14 },
                    { header: 'Trial ends', value: (b) => b.trial_ends_on, kind: 'date', width: 14 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr><th>Branch</th><th>Plan</th><th>Status</th><th>Period ends</th><th>Trial ends</th><th>Action</th></tr>
                  </thead>
                  <tbody>
                    {branchesPager.pageRows.map((b) => {
                      const st = b.derived_status ?? b.status;
                      const open = branchInvoices(b.branch_id).filter(payable);
                      const outstanding = open.reduce((sum, inv) => sum + Number(inv.outstanding), 0);
                      return (
                        <Fragment key={b.branch_id}>
                          <tr>
                            <td>
                              <strong>{b.branch_name}</strong>
                              <div className="gv-muted">{b.branch_code}</div>
                            </td>
                            <td>
                              {b.plan_name ?? <span className="gv-muted">No plan</span>}
                              {b.snapshot?.price !== undefined && b.snapshot?.price !== null && (
                                <div className="gv-muted">{fmtMoney(b.snapshot.price)}{b.snapshot.duration_months === 1 ? '/month' : b.snapshot.duration_months === 12 ? '/year' : b.snapshot.duration_months ? ` / ${b.snapshot.duration_months} months` : ''}</div>
                              )}
                            </td>
                            <td>{st ? <Badge tone={statusTone(st)}>{statusLabel(st)}</Badge> : <span className="gv-muted">—</span>}</td>
                            <td>
                              {fmtDate(b.current_period_end)}
                              {b.days_remaining !== null && b.days_remaining !== undefined && (
                                <div className="gv-muted">{b.days_remaining} day(s) remaining</div>
                              )}
                            </td>
                            <td>{fmtDate(b.trial_ends_on)}</td>
                            <td>
                              <ActionStack>
                                <ActionButton action="details" onClick={() => setDetailsId(b.branch_id)}>
                                  Details
                                </ActionButton>
                                {branchActions(b, open, outstanding)}
                              </ActionStack>
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {detailsBranch && (
        <DetailsDialog
          title={detailsBranch.branch_name}
          badge={detailsStatus ? <Badge tone={statusTone(detailsStatus)}>{statusLabel(detailsStatus)}</Badge> : undefined}
          onClose={() => setDetailsId(null)}
          actions={branchActions(detailsBranch, detailsOpen, detailsOutstanding)}
        >
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span><span className="gv-muted">Branch: </span>{detailsBranch.branch_name} ({detailsBranch.branch_code})</span>
                          <span><span className="gv-muted">Plan: </span>{detailsBranch.plan_name ?? 'No plan'}</span>
                          <span><span className="gv-muted">Status: </span>{detailsStatus ? statusLabel(detailsStatus) : '—'}</span>
                          <span><span className="gv-muted">Started: </span>{fmtDate(detailsBranch.starts_on)}</span>
                          <span><span className="gv-muted">Period: </span>{fmtDate(detailsBranch.current_period_start)} → {fmtDate(detailsBranch.current_period_end)}</span>
                          <span><span className="gv-muted">Trial ends: </span>{fmtDate(detailsBranch.trial_ends_on)}</span>
                          <span><span className="gv-muted">Grace ends: </span>{fmtDate(detailsBranch.grace_ends_on)}</span>
                          <span><span className="gv-muted">Open invoices: </span>{detailsOpen.length}{detailsOpen.length > 0 ? ` — ${fmtMoney(detailsOutstanding)} outstanding` : ''}</span>
                        </div>
        </DetailsDialog>
      )}

      <div id="gv-invoices" style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3>{filterBranch ? `Invoices — ${filterBranch.branch_name}` : 'Invoices'}</h3>
        <span style={{ flex: 1 }} />
        {branchFilter && (
          <button type="button" className="gv-btn-secondary" onClick={() => setBranchFilter(null)}>Show all branches</button>
        )}
      </div>
      {!invoices && <ListLoading />}
      {invoices && shownInvoices.length === 0 && <ListEmpty>{branchFilter ? 'No invoices for this branch.' : 'No invoices yet.'}</ListEmpty>}
      {invoices && shownInvoices.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={invoicesPager} noun="invoices" />
          </div>
          <ListExportButtons
            title={filterBranch ? `Invoices \u2014 ${filterBranch.branch_name}` : 'Invoices'}
            rows={invoicesPager.filteredRows}
            criteria={invoicesCriteria}
            columns={[
              { header: 'Invoice No', value: (inv) => inv.invoice_no, width: 18 },
              { header: 'Plan', value: (inv) => inv.plan_name, width: 22 },
              { header: 'Branch', value: (inv) => (inv.branch_name ? `${inv.branch_name}${inv.branch_code ? ` (${inv.branch_code})` : ''}` : null), width: 26 },
              { header: 'Status', value: (inv) => statusLabel(inv.status), width: 16 },
              { header: 'Period from', value: (inv) => inv.period_from, kind: 'date', width: 14 },
              { header: 'Period to', value: (inv) => inv.period_to, kind: 'date', width: 14 },
              { header: 'Due date', value: (inv) => inv.due_date, kind: 'date', width: 14 },
              { header: 'Invoice total', value: (inv) => Number(inv.amount) + Number(inv.adjustment), kind: 'money', total: true, width: 16 },
              { header: 'Paid', value: (inv) => Number(inv.paid_amount), kind: 'money', total: true, width: 16 },
              { header: 'Outstanding', value: (inv) => Number(inv.outstanding), kind: 'money', total: true, width: 16 },
            ]}
          />
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {invoicesPager.pageRows.map((inv) => {
          const due = Number(inv.amount) + Number(inv.adjustment);
          return (
            <div key={inv.id} className="gv-card" style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
                <strong>{inv.invoice_no}</strong>
                <span>{inv.plan_name}</span>
                {inv.branch_name && <span className="gv-muted">{inv.branch_name}{inv.branch_code ? ` (${inv.branch_code})` : ''}</span>}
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

              <InvoicePayments payments={inv.payments} invoiceNo={inv.invoice_no} />

              {payingId === inv.id && (
                <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
                    <div className="gv-field">
                      <label>Amount (Rs)</label>
                      <NumericInput kind="amount" label="Amount (Rs)" min="1" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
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
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="gv-btn"
                      style={{ width: 'auto' }}
                      onClick={() => submitPayment(inv)}
                      disabled={submitting || !(Number(payAmount) > 0)}
                    >
                      {submitting ? <><VaultWheel size="sm" /> Submitting…</> : 'Submit payment'}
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
