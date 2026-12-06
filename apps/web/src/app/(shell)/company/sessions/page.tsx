'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';

// Sessions screen (SB5b): every live sign-in for YOUR account, with the
// device, IP and activity the audit design calls for. Revoking another
// session signs that device out immediately; revoking this one signs you
// out here too. If a stolen refresh token is ever replayed, the API revokes
// ALL sessions automatically and this list empties.

interface SessionRow {
  id: string;
  created_at: string;
  last_seen_at: string | null;
  ip_address: string | null;
  user_agent: string | null;
  device_label: string | null;
  current: boolean;
}

function fmt(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function SessionsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setRows(await api<SessionRow[]>('/auth/sessions'));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const pager = useRecordPager(rows, (r) => [
    r.device_label ?? 'Unnamed device', r.ip_address ?? '', r.user_agent ?? '',
    r.current ? 'This device' : '',
  ].join(' '));

  async function revoke(row: SessionRow) {
    setError(''); setNotice('');
    try {
      await api(`/auth/sessions/${row.id}/revoke`, { method: 'POST', body: '{}' });
      if (row.current) {
        setToken(null);
        router.replace('/login');
        return;
      }
      setNotice('Session signed out.');
      await load();
    } catch (err: any) { setError(err.message); }
  }

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>My sign-in sessions</h2>
      <p className="gv-muted">
        If you see a session you don&apos;t recognise, revoke it and change your password.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p className="gv-muted">{notice}</p>}
      {rows.length > 0 && <RecordPagerBar pager={pager} noun="sessions" />}
      <div className="gv-table-wrap">
      <table className="gv-table">
        <thead>
          <tr><th>Device</th><th>IP address</th><th>Browser / system</th><th>Signed in</th><th>Last active</th><th></th></tr>
        </thead>
        <tbody>
          {pager.pageRows.map((r) => (
            <tr key={r.id}>
              <td>{r.device_label ?? 'Unnamed device'}{r.current && <> <span className="gv-badge">This device</span></>}</td>
              <td>{r.ip_address ?? '—'}</td>
              <td className="gv-muted" style={{ maxWidth: '22rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.user_agent ?? '—'}</td>
              <td>{fmt(r.created_at)}</td>
              <td>{fmt(r.last_seen_at)}</td>
              <td><button className="gv-btn-secondary" onClick={() => revoke(r)}>{r.current ? 'Sign out' : 'Revoke'}</button></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={6} className="gv-muted">No active sessions.</td></tr>}
        </tbody>
      </table>
      </div>
    </div>
  );
}
