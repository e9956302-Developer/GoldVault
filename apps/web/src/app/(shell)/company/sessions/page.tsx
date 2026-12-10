'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import {
  ACTION_COLORS, ActionButton, ActionStack, DetailsRow, IconCheck, IconEye, IconX,
  ListEmpty, ListLoading, ToneBadge, useEscapeClose,
} from '@/components/record-actions';

// Sessions screen (SB5b): every live sign-in for YOUR account, with the
// device, IP and activity the audit design calls for. Revoking another
// session signs that device out immediately; revoking this one signs you
// out here too. If a stolen refresh token is ever replayed, the API revokes
// ALL sessions automatically and this list empties. Existing panel follows
// the Existing Plans pattern (owner, 10 Dec 2026); sessions are revoked,
// not soft-deleted, so there is no Show-deleted toggle.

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
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEscapeClose(detailsId !== null, () => setDetailsId(null));
  useEscapeClose(revokingId !== null, () => setRevokingId(null));

  const load = useCallback(async () => {
    try {
      setRows(await api<SessionRow[]>('/auth/sessions'));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const pager = useRecordPager(rows ?? [], (r) => [
    r.device_label ?? 'Unnamed device', r.ip_address ?? '', r.user_agent ?? '',
    r.current ? 'This device' : '',
  ].join(' '));

  async function revoke(row: SessionRow) {
    setError(''); setNotice(''); setBusy(true);
    try {
      await api(`/auth/sessions/${row.id}/revoke`, { method: 'POST', body: '{}' });
      if (row.current) {
        setToken(null);
        router.replace('/login');
        return;
      }
      setRevokingId(null);
      setNotice('Session signed out.');
      await load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>My sign-in sessions</h2>
      <p className="gv-muted">
        If you see a session you don&apos;t recognise, revoke it and change your password.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p className="gv-muted">{notice}</p>}
      {rows === null && <ListLoading />}
      {rows !== null && rows.length === 0 && <ListEmpty>No active sessions.</ListEmpty>}
      {rows !== null && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="sessions" />
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead>
            <tr><th>Session</th><th>Status</th><th>Signed in</th><th>Last active</th><th>Action</th></tr>
          </thead>
          <tbody>
            {pager.pageRows.map((r) => (
              <Fragment key={r.id}>
              <tr>
                <td>
                  <strong>{r.device_label ?? 'Unnamed device'}</strong>
                  <div className="gv-muted">{r.ip_address ?? '—'}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {r.current ? <ToneBadge tone="ok">This device</ToneBadge> : <ToneBadge tone="muted">Other device</ToneBadge>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmt(r.created_at)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmt(r.last_seen_at)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {revokingId === r.id ? (
                    <div style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <p style={{ margin: '0 0 0.45rem', color: 'var(--gv-danger)' }}>
                        {r.current
                          ? 'Sign out on this device? You will need to sign in again here.'
                          : `Revoke the session on ${r.device_label ?? 'the unnamed device'}? That device is signed out immediately.`}
                      </p>
                      <ActionStack>
                        <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => void revoke(r)}>
                          <IconCheck />
                          {busy ? 'Working…' : r.current ? 'Confirm sign out' : 'Confirm revoke'}
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.cancel} onClick={() => setRevokingId(null)}>
                          <IconX />
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <>
                      <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === r.id ? null : r.id)}>
                        <IconEye />
                        {detailsId === r.id ? 'Close' : 'Details'}
                      </ActionButton>
                      <ActionButton color={ACTION_COLORS.destructive} onClick={() => setRevokingId(r.id)}>
                        <IconX />
                        {r.current ? 'Sign out' : 'Revoke'}
                      </ActionButton>
                    </>
                  )}
                </td>
              </tr>
              {detailsId === r.id && (
                <DetailsRow colSpan={5}>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                    <span><span className="gv-muted">Device: </span>{r.device_label ?? 'Unnamed device'}{r.current ? ' (this device)' : ''}</span>
                    <span><span className="gv-muted">IP address: </span>{r.ip_address ?? '—'}</span>
                    <span><span className="gv-muted">Signed in: </span>{new Date(r.created_at).toLocaleString()}</span>
                    <span><span className="gv-muted">Last active: </span>{r.last_seen_at ? new Date(r.last_seen_at).toLocaleString() : '—'}</span>
                    <span><span className="gv-muted">Browser / system: </span>{r.user_agent ?? '—'}</span>
                  </div>
                </DetailsRow>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
        </div>
        </>
      )}
    </div>
  );
}
