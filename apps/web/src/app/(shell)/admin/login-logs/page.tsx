'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, DetailsDialog, ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';

// Login Logs (three-part structure Part 1; REQ-141): the platform's
// login-forensics view over the append-only login_logs — every sign-in
// attempt with IP, device (user agent), outcome and failure reason.
// Existing panel follows the Existing Plans pattern (owner, 10 Dec 2026);
// logs are append-only, so Details is the only action.

interface LoginSummary {
  total: number | string;
  failed_today: number | string;
  signed_in_today: number | string;
  accounts_today: number | string;
}

interface LoginLog {
  id: number; created_at: string; email_attempted: string; success: boolean;
  reason: string | null; ip_address: string | null; user_agent: string | null;
  company_name: string | null; employee_name: string | null;
}

const inputStyle: React.CSSProperties = { width: '100%' };

function localDateString(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function LoginLogsPage() {
  const [rows, setRows] = useState<LoginLog[] | null>(null);
  // Summary strip figures come from an unfiltered fetch (the list is
  // server-filtered by email/outcome/dates, so counting `rows` would
  // collapse the strip to the applied filter). The API caps the list
  // at the latest 500 attempts, newest first — figures cover that
  // loaded set; a true all-time total needs a server aggregate.
  const [summary, setSummary] = useState<LoginLog[] | null>(null);
  const [agg, setAgg] = useState<LoginSummary | null>(null);
  const [aggSettled, setAggSettled] = useState(false);
  const [summaryError, setSummaryError] = useState(false);
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailsId, setDetailsId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (email.trim()) qs.set('email', email.trim());
      if (outcome) qs.set('success', outcome);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      setRows(await api<LoginLog[]>(`/admin/login-logs?${qs.toString()}`));
      setError('');
    } catch (err: any) { setError(err.message ?? String(err)); }
    finally { setBusy(false); }
  }, [email, outcome, from, to]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    // Server aggregate first (true all-time total, cap-proof today
    // counts); on failure fall back to the previous latest-500 fetch.
    api<LoginSummary>('/admin/login-logs/summary')
      .then((s) => { setAgg(s); setAggSettled(true); setSummaryError(false); })
      .catch(() => {
        setAggSettled(true);
        api<LoginLog[]>('/admin/login-logs?limit=10000')
          .then((logs) => { setSummary(logs); setSummaryError(false); })
          .catch(() => setSummaryError(true));
      });
  }, []);

  const pager = useRecordPager(rows ?? [], (r) => [
    r.email_attempted, r.employee_name ?? '', r.company_name ?? '',
    r.success ? 'Signed in' : 'Failed', r.reason ?? '', r.ip_address ?? '', fmtWhen(r.created_at),
  ].join(' '));

  const detailsLog = detailsId !== null ? (rows ?? []).find((r) => r.id === detailsId) ?? null : null;

  const today = localDateString(new Date());
  const todayLogs = (summary ?? []).filter((r) => localDateString(new Date(r.created_at)) === today);
  const pickOutcomeToday = (value: string) => {
    const day = localDateString(new Date());
    setEmail(''); setOutcome(value); setFrom(day); setTo(day);
  };
  const summaryItems = [
    {
      label: agg ? 'Attempts' : 'Attempts (latest 500)', value: agg ? Number(agg.total) || 0 : summary?.length ?? 0, tone: 'history',
      onClick: () => { setEmail(''); setOutcome(''); setFrom(''); setTo(''); },
      active: !email && !outcome && !from && !to,
    },
    {
      label: 'Failed today', value: agg ? Number(agg.failed_today) || 0 : todayLogs.filter((r) => !r.success).length, tone: 'reject',
      onClick: () => pickOutcomeToday('false'),
      active: !email && outcome === 'false' && from === today && to === today,
    },
    {
      label: 'Signed in today', value: agg ? Number(agg.signed_in_today) || 0 : todayLogs.filter((r) => r.success).length, tone: 'openSession',
      onClick: () => pickOutcomeToday('true'),
      active: !email && outcome === 'true' && from === today && to === today,
    },
    {
      label: 'Accounts today', tone: 'details',
      value: agg ? Number(agg.accounts_today) || 0 : new Set(todayLogs.map((r) => r.email_attempted.toLowerCase())).size,
    },
  ];

  return (
    <div>
      <ShortcutGuide variant="list" />
      {error && <p className="gv-error">{error}</p>}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Email contains</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value.replace(/\s+/g, ''))} style={inputStyle} placeholder="name@example.com" />
          </div>
          <div className="gv-field">
            <label>Outcome</label>
            <select value={outcome} onChange={(e) => setOutcome(e.target.value)} style={inputStyle}>
              <option value="">All attempts</option>
              <option value="true">Successful</option>
              <option value="false">Failed</option>
            </select>
          </div>
          <div className="gv-field">
            <label>From</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={inputStyle} />
          </div>
          <div className="gv-field">
            <label>To</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={inputStyle} />
          </div>
        </div>
      </div>

      {!summaryError && !(error && rows === null) && (
        <SummaryStrip loading={!aggSettled || (!agg && summary === null)} items={summaryItems} />
      )}
      {busy && rows === null && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>No login attempts match these filters.</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="login attempts" />
          </div>
          <ListExportButtons
            title="Login Logs"
            rows={pager.filteredRows}
            criteria={[
              pager.query && `Search: "${pager.query}"`,
              email.trim() && `Email contains: "${email.trim()}"`,
              outcome && `Outcome: ${outcome === 'true' ? 'Successful' : 'Failed'}`,
              from && `From: ${from}`,
              to && `To: ${to}`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Sign-in', value: (r) => `${r.employee_name ? `${r.employee_name} (${r.email_attempted})` : r.email_attempted} · ${r.ip_address ?? 'No IP recorded'}`, width: 44 },
              { header: 'Result', value: (r) => (r.success ? 'Signed in' : 'Failed'), width: 16 },
              { header: 'Company', value: (r) => r.company_name, width: 28 },
              { header: 'When', value: (r) => r.created_at, kind: 'date', width: 16 },
            ]}
          />
        </div>
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Sign-in</th><th>Result</th><th>Company</th><th>When</th><th>Action</th></tr></thead>
            <tbody>
              {pager.pageRows.map((r) => (
                <Fragment key={r.id}>
                  <tr>
                    <td>
                      <strong>{r.employee_name ?? r.email_attempted}</strong>
                      <div className="gv-muted">
                        {r.employee_name ? `${r.email_attempted} · ` : ''}{r.ip_address ?? 'No IP recorded'}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {r.success ? <ToneBadge tone="ok">Signed in</ToneBadge> : <ToneBadge tone="danger">Failed</ToneBadge>}
                    </td>
                    <td>{r.company_name ?? <span className="gv-muted">—</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(r.created_at)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <ActionButton action="details" onClick={() => setDetailsId(r.id)}>
                        Details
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
      {detailsLog && (
        <DetailsDialog
          title={detailsLog.employee_name ?? detailsLog.email_attempted}
          badge={detailsLog.success ? <ToneBadge tone="ok">Signed in</ToneBadge> : <ToneBadge tone="danger">Failed</ToneBadge>}
          onClose={() => setDetailsId(null)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Email attempted: </span>{detailsLog.email_attempted}</span>
            <span><span className="gv-muted">Account: </span>{detailsLog.employee_name ?? '—'}</span>
            <span><span className="gv-muted">Company: </span>{detailsLog.company_name ?? '—'}</span>
            <span><span className="gv-muted">Result: </span>{detailsLog.success ? 'Signed in' : 'Failed'}</span>
            {detailsLog.reason && <span><span className="gv-muted">Reason: </span>{detailsLog.reason}</span>}
            <span><span className="gv-muted">IP: </span>{detailsLog.ip_address ?? '—'}</span>
            <span><span className="gv-muted">When: </span>{new Date(detailsLog.created_at).toLocaleString()}</span>
            <span><span className="gv-muted">Device: </span>{detailsLog.user_agent ?? '—'}</span>
          </div>
        </DetailsDialog>
      )}
    </div>
  );
}
