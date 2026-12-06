'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';

// Login Logs (three-part structure Part 1; REQ-141): the platform's
// login-forensics view over the append-only login_logs — every sign-in
// attempt with IP, device (user agent), outcome and failure reason.

interface LoginLog {
  id: number; created_at: string; email_attempted: string; success: boolean;
  reason: string | null; ip_address: string | null; user_agent: string | null;
  company_name: string | null; employee_name: string | null;
}

const inputStyle: React.CSSProperties = { width: '100%' };

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function LoginLogsPage() {
  const [rows, setRows] = useState<LoginLog[] | null>(null);
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  const pager = useRecordPager(rows ?? [], (r) => [
    r.email_attempted, r.employee_name ?? '', r.company_name ?? '',
    r.success ? 'Signed in' : 'Failed', r.reason ?? '', r.ip_address ?? '', fmtWhen(r.created_at),
  ].join(' '));

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>Login Logs</h2>
      {error && <p className="gv-error">{error}</p>}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Email contains</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} style={inputStyle} />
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

      {busy && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No login attempts match these filters.</p>}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="login attempts" />
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>When</th><th>Email</th><th>Account</th><th>Company</th><th>Outcome</th><th>Reason</th><th>IP</th><th>Device</th></tr></thead>
            <tbody>
              {pager.pageRows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(r.created_at)}</td>
                  <td>{r.email_attempted}</td>
                  <td>{r.employee_name ?? '—'}</td>
                  <td>{r.company_name ?? '—'}</td>
                  <td>{r.success ? 'Signed in' : 'Failed'}</td>
                  <td>{r.reason ?? '—'}</td>
                  <td>{r.ip_address ?? '—'}</td>
                  <td style={{ maxWidth: '22rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.user_agent ?? ''}>{r.user_agent ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
