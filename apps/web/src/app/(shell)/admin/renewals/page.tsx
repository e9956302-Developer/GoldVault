'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, DetailsDialog, ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';

// Trial Expiry / Renewals (Phase A option 4): view-only call list
// over live branch subscriptions — expiring in 30/7/1 days, overdue
// money, grace and expired. Recording a payment stays in Payments;
// the reminder button reuses the Reminders API.

interface RenewalRow {
  branch_subscription_id: string;
  company_id: string;
  company_name: string;
  branch_name: string;
  branch_code: string;
  plan_name: string | null;
  plan_price: number;
  status: string;
  trial_ends_on: string | null;
  current_period_end: string;
  grace_ends_on: string;
  effective_end_on: string;
  days_left: number;
  bucket: string;
  amount_due: number;
  unpaid_count: number;
  oldest_unpaid_due_on: string | null;
  owner_name: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
}

interface RenewalsResponse {
  today: string;
  counts: Record<string, number>;
  total: number;
  rows: RenewalRow[];
}

const BUCKET_LABEL: Record<string, string> = {
  expired: 'Expired', grace: 'Grace', overdue: 'Overdue',
  due_1: 'Expiring in 1 day', due_7: 'Expiring in 7 days',
  due_30: 'Expiring in 30 days', later: 'Later',
};
const STATUS_LABEL: Record<string, string> = {
  trialing: 'Trial', active: 'Active', grace: 'Grace', expired: 'Expired',
};

const rs = (n: number) => `Rs ${n.toLocaleString('en-PK')}`;
function fmtDay(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString([], {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}
function daysText(r: RenewalRow): string {
  if (r.bucket === 'expired') return `Expired ${fmtDay(r.effective_end_on)}`;
  if (r.bucket === 'grace') return `Grace until ${fmtDay(r.grace_ends_on)}`;
  if (r.days_left < 0) return `${-r.days_left} day${r.days_left === -1 ? '' : 's'} past end`;
  if (r.days_left === 0) return 'Ends today';
  return `${r.days_left} day${r.days_left === 1 ? '' : 's'} left`;
}
function bucketBadge(r: RenewalRow) {
  if (r.bucket === 'expired' || r.bucket === 'overdue') return <ToneBadge tone="danger">{BUCKET_LABEL[r.bucket]}</ToneBadge>;
  if (r.bucket === 'grace' || r.bucket === 'due_1') return <ToneBadge tone="danger">{BUCKET_LABEL[r.bucket]}</ToneBadge>;
  if (r.bucket === 'due_7' || r.bucket === 'due_30') return <ToneBadge tone="muted">{BUCKET_LABEL[r.bucket]}</ToneBadge>;
  return <ToneBadge tone="ok">{BUCKET_LABEL[r.bucket]}</ToneBadge>;
}
function defaultRemindAt(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function RenewalsPage() {
  const [data, setData] = useState<RenewalsResponse | null>(null);
  const [bucket, setBucket] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [reminderRow, setReminderRow] = useState<RenewalRow | null>(null);
  const [remindAt, setRemindAt] = useState(defaultRemindAt());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api<RenewalsResponse>(`/admin/renewals${bucket ? `?bucket=${bucket}` : ''}`));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load renewals'); }
  }, [bucket]);

  useEffect(() => { load(); }, [load]);

  async function createReminder(r: RenewalRow) {
    if (!remindAt) { setError('Remind at is required'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/admin/reminders', {
        method: 'POST',
        body: JSON.stringify({
          type: 'call',
          title: `Renewal call — ${r.company_name} (${r.branch_name})`,
          details: `${r.plan_name ?? 'Plan'} ${STATUS_LABEL[r.status] ?? r.status}, ends ${fmtDay(r.effective_end_on)}${r.amount_due > 0 ? `, ${rs(r.amount_due)} due` : ''}.`,
          person: r.owner_name,
          companyName: r.company_name,
          phone: r.phone,
          whatsapp: r.whatsapp,
          email: r.email,
          remindAt: new Date(remindAt).toISOString(),
          priority: r.bucket === 'expired' || r.bucket === 'grace' || r.bucket === 'due_1' ? 'high' : 'normal',
        }),
      });
      setNotice(`Reminder created for ${r.company_name} — see Reminders.`);
      setReminderRow(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not create reminder'); }
    finally { setBusy(false); }
  }

  const rows = data?.rows ?? null;
  const pager = useRecordPager(rows ?? [], (r) => [
    r.company_name, r.branch_name, r.branch_code, r.plan_name ?? '',
    STATUS_LABEL[r.status] ?? r.status, BUCKET_LABEL[r.bucket],
    r.owner_name ?? '', r.phone ?? '', r.whatsapp ?? '', r.email ?? '',
  ].join(' '));

  const detailsRow = detailsId ? (rows ?? []).find((r) => r.branch_subscription_id === detailsId) ?? null : null;
  const counts = data?.counts ?? {};

  function rowActions(r: RenewalRow) {
    return (
      <>
        <ActionButton action="add" onClick={() => { setReminderRow(r); setRemindAt(defaultRemindAt()); setDetailsId(null); }}>
          Reminder
        </ActionButton>
        <Link href="/admin/payments" style={{ textDecoration: 'none' }}>
          <ActionButton action="pay" onClick={() => undefined}>Record payment</ActionButton>
        </Link>
      </>
    );
  }

  return (
    <div>
      <ShortcutGuide variant="list" />
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
        <label>
          Bucket{' '}
          <select value={bucket} onChange={(e) => setBucket(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
            <option value="">All</option>
            {Object.entries(BUCKET_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <span style={{ flex: 1 }} />
        <Link href="/admin/payments">Record a payment in Payments</Link>
      </div>
      {error && <p role="alert" className="gv-error">{error}</p>}
      {notice && <p data-gv-success role="status" className="gv-notice">{notice}</p>}

      {!(error && data === null) && (
        <SummaryStrip
          loading={data === null}
          items={[
            { label: 'All branches', value: data?.total ?? 0, tone: 'details', onClick: () => setBucket(''), active: bucket === '' },
            { label: 'Expired', value: counts.expired ?? 0, tone: 'delete', onClick: () => setBucket('expired'), active: bucket === 'expired' },
            { label: 'Grace', value: counts.grace ?? 0, tone: 'suspend', onClick: () => setBucket('grace'), active: bucket === 'grace' },
            { label: 'Overdue', value: counts.overdue ?? 0, tone: 'dismiss', onClick: () => setBucket('overdue'), active: bucket === 'overdue' },
            { label: 'Expiring in 1 day', value: counts.due_1 ?? 0, tone: 'extend', onClick: () => setBucket('due_1'), active: bucket === 'due_1' },
            { label: 'Expiring in 7 days', value: counts.due_7 ?? 0, tone: 'history', onClick: () => setBucket('due_7'), active: bucket === 'due_7' },
            { label: 'Expiring in 30 days', value: counts.due_30 ?? 0, tone: 'renew', onClick: () => setBucket('due_30'), active: bucket === 'due_30' },
          ]}
        />
      )}

      {rows === null && <ListLoading />}
      {rows && rows.length === 0 && !error && (
        <ListEmpty>{bucket ? `No branches in ${BUCKET_LABEL[bucket]}.` : 'No branch subscriptions yet.'}</ListEmpty>
      )}
      {rows && rows.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={pager} noun="branches" />
            </div>
            <ListExportButtons
              title="Trial Expiry / Renewals"
              rows={pager.filteredRows}
              criteria={[
                pager.query && `Search: "${pager.query}"`,
                bucket && `Bucket: ${BUCKET_LABEL[bucket]}`,
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Company', value: (r) => r.company_name, width: 32 },
                { header: 'Branch', value: (r) => `${r.branch_code} - ${r.branch_name}`, width: 26 },
                { header: 'Plan', value: (r) => r.plan_name, width: 24 },
                { header: 'Plan price', value: (r) => r.plan_price, kind: 'money', total: true, width: 16 },
                { header: 'Status', value: (r) => STATUS_LABEL[r.status] ?? r.status, width: 14 },
                { header: 'Bucket', value: (r) => BUCKET_LABEL[r.bucket], width: 22 },
                { header: 'Ends', value: (r) => fmtDay(r.effective_end_on), width: 18 },
                { header: 'Days left', value: (r) => r.days_left, kind: 'count', width: 12 },
                { header: 'Amount due', value: (r) => r.amount_due, kind: 'money', total: true, width: 16 },
                { header: 'Owner', value: (r) => r.owner_name, width: 24 },
                { header: 'Phone', value: (r) => r.phone, width: 18 },
                { header: 'WhatsApp', value: (r) => r.whatsapp, width: 18 },
                { header: 'Email', value: (r) => r.email, width: 28 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%', minWidth: 0 }}>
              <thead>
                <tr><th>Company / Branch</th><th>Plan</th><th>Ends</th><th>Amount due</th><th>Contact</th><th>Action</th></tr>
              </thead>
              <tbody>
                {pager.pageRows.map((r) => (
                  <Fragment key={r.branch_subscription_id}>
                    <tr>
                      <td>
                        <strong>{r.company_name}</strong>
                        <div className="gv-muted">{r.branch_code} - {r.branch_name} · {STATUS_LABEL[r.status] ?? r.status}</div>
                      </td>
                      <td>
                        {r.plan_name ?? <span className="gv-muted">—</span>}
                        <div className="gv-muted">{rs(r.plan_price)}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {bucketBadge(r)}
                        <div>{fmtDay(r.effective_end_on)}</div>
                        <div className="gv-muted">{daysText(r)}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.amount_due > 0 ? <strong>{rs(r.amount_due)}</strong> : <span className="gv-muted">—</span>}
                        {r.unpaid_count > 0 && <div className="gv-muted">{r.unpaid_count} unpaid invoice{r.unpaid_count === 1 ? '' : 's'}</div>}
                      </td>
                      <td>
                        {r.phone || r.whatsapp || r.email || <span className="gv-muted">—</span>}
                        {r.owner_name && <div className="gv-muted">{r.owner_name}</div>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <ActionButton action="details" onClick={() => setDetailsId(r.branch_subscription_id)}>Details</ActionButton>
                        <ActionButton action="add" onClick={() => { setReminderRow(r); setRemindAt(defaultRemindAt()); }}>
                          Reminder
                        </ActionButton>
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {detailsRow && (
        <DetailsDialog
          title={`${detailsRow.company_name} — ${detailsRow.branch_name}`}
          badge={bucketBadge(detailsRow)}
          onClose={() => setDetailsId(null)}
          actions={rowActions(detailsRow)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Company: </span>{detailsRow.company_name}</span>
            <span><span className="gv-muted">Branch: </span>{detailsRow.branch_code} - {detailsRow.branch_name}</span>
            <span><span className="gv-muted">Plan: </span>{detailsRow.plan_name ?? '—'} ({rs(detailsRow.plan_price)})</span>
            <span><span className="gv-muted">Status: </span>{STATUS_LABEL[detailsRow.status] ?? detailsRow.status}</span>
            {detailsRow.trial_ends_on && <span><span className="gv-muted">Trial ends: </span>{fmtDay(detailsRow.trial_ends_on)}</span>}
            <span><span className="gv-muted">Period ends: </span>{fmtDay(detailsRow.current_period_end)}</span>
            <span><span className="gv-muted">Grace ends: </span>{fmtDay(detailsRow.grace_ends_on)}</span>
            <span><span className="gv-muted">Amount due: </span>{rs(detailsRow.amount_due)}</span>
            {detailsRow.oldest_unpaid_due_on && (
              <span><span className="gv-muted">Oldest unpaid due: </span>{fmtDay(detailsRow.oldest_unpaid_due_on)}</span>
            )}
            {detailsRow.owner_name && <span><span className="gv-muted">Owner: </span>{detailsRow.owner_name}</span>}
            {detailsRow.phone && <span><span className="gv-muted">Phone: </span>{detailsRow.phone}</span>}
            {detailsRow.whatsapp && <span><span className="gv-muted">WhatsApp: </span>{detailsRow.whatsapp}</span>}
            {detailsRow.email && <span><span className="gv-muted">Email: </span>{detailsRow.email}</span>}
          </div>
        </DetailsDialog>
      )}

      {reminderRow && (
        <DetailsDialog
          title={`Reminder — ${reminderRow.company_name}`}
          badge={bucketBadge(reminderRow)}
          onClose={() => setReminderRow(null)}
          actions={(
            <ActionButton action="add" disabled={busy || !remindAt} onClick={() => void createReminder(reminderRow)}>
              Create reminder
            </ActionButton>
          )}
        >
          <div style={{ display: 'grid', gap: '0.6rem', maxWidth: '34rem' }}>
            <p style={{ margin: 0 }}>
              Call {reminderRow.owner_name ?? reminderRow.company_name}
              {reminderRow.phone ? ` on ${reminderRow.phone}` : ''}
              {' '}— {reminderRow.plan_name ?? 'plan'} ends {fmtDay(reminderRow.effective_end_on)}
              {reminderRow.amount_due > 0 ? `, ${rs(reminderRow.amount_due)} due` : ''}.
            </p>
            <div className="gv-field">
              <label>Remind at</label>
              <input type="datetime-local" value={remindAt} onChange={(e) => setRemindAt(e.target.value)} />
            </div>
          </div>
        </DetailsDialog>
      )}
    </div>
  );
}
