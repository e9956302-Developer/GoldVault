'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DetailsDialog,
  ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';
import { ListExportButtons } from '@/components/list-export-buttons';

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

  const load = useCallback(async () => {
    try {
      setRows(await api<SessionRow[]>('/auth/sessions'));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const pager = useRecordPager(rows ?? [], (r) => [
    r.device_label ?? 'Unnamed device', r.ip_address ?? '', r.user_agent ?? '',
    r.current ? 'This device' : 'Other device',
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
      setDetailsId(null);
      setNotice('Session signed out.');
      await load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function sessionActions(r: SessionRow) {
    return (
      <ActionButton action="revoke" onClick={() => setRevokingId(r.id)}>
        {r.current ? 'Sign out' : 'Revoke'}
      </ActionButton>
    );
  }

  const detailsSession = detailsId ? (rows ?? []).find((r) => r.id === detailsId) ?? null : null;
  const exportCriteria = pager.query.trim() === 'This device' ? 'Status: This device'
    : pager.query.trim() === 'Other device' ? 'Status: Other device'
    : pager.query.trim() ? `Search: "${pager.query.trim()}"` : undefined;

  return (
    <div>
      <ShortcutGuide variant="list" />
      <p className="gv-muted">
        If you see a session you don&apos;t recognise, revoke it and change your password.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p className="gv-muted">{notice}</p>}
      {(!error || rows) && (
        <SummaryStrip
          loading={rows === null}
          items={[
            { label: 'Active sessions', value: rows?.length ?? 0, onClick: () => pager.setQuery(''), active: pager.query === '' },
            { label: 'This device', value: (rows ?? []).filter((r) => r.current).length, tone: 'verify', onClick: () => pager.setQuery('This device'), active: pager.query === 'This device' },
            { label: 'Other devices', value: (rows ?? []).filter((r) => !r.current).length, tone: 'history', onClick: () => pager.setQuery('Other device'), active: pager.query === 'Other device' },
          ]}
        />
      )}
      {rows === null && <ListLoading />}
      {rows !== null && rows.length === 0 && <ListEmpty>No active sessions.</ListEmpty>}
      {rows !== null && rows.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="sessions" />
          </div>
          <ListExportButtons
            title="Active Sessions"
            rows={pager.filteredRows}
            criteria={exportCriteria}
            columns={[
              { header: 'Session', value: (r) => `${r.device_label ?? 'Unnamed device'}${r.ip_address ? ` (${r.ip_address})` : ''}`, width: 32 },
              { header: 'Status', value: (r) => (r.current ? 'This device' : 'Other device'), width: 16 },
              { header: 'Signed in', value: (r) => r.created_at, kind: 'date', width: 14 },
              { header: 'Last active', value: (r) => r.last_seen_at, kind: 'date', width: 14 },
            ]}
          />
        </div>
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
                  <ActionButton action="details" onClick={() => setDetailsId(r.id)}>
                    Details
                  </ActionButton>
                  {sessionActions(r)}
                </td>
              </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
        </div>
        </>
      )}

      {detailsSession && (
        <DetailsDialog
          title={detailsSession.device_label ?? 'Unnamed device'}
          badge={detailsSession.current ? <ToneBadge tone="ok">This device</ToneBadge> : <ToneBadge tone="muted">Other device</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={sessionActions(detailsSession)}
        >
                <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                  <span><span className="gv-muted">Device: </span>{detailsSession.device_label ?? 'Unnamed device'}{detailsSession.current ? ' (this device)' : ''}</span>
                  <span><span className="gv-muted">IP address: </span>{detailsSession.ip_address ?? '—'}</span>
                  <span><span className="gv-muted">Signed in: </span>{new Date(detailsSession.created_at).toLocaleString()}</span>
                  <span><span className="gv-muted">Last active: </span>{detailsSession.last_seen_at ? new Date(detailsSession.last_seen_at).toLocaleString() : '—'}</span>
                  <span><span className="gv-muted">Browser / system: </span>{detailsSession.user_agent ?? '—'}</span>
                </div>
        </DetailsDialog>
      )}
      {revokingId !== null && (() => {
        const r = rows?.find((x) => x.id === revokingId);
        if (!r) return null;
        return (
          <ConfirmAction
            title={r.current ? 'Sign out' : 'Revoke session'}
            impact={r.current
              ? 'Sign out on this device? You will need to sign in again here.'
              : `Revoke the session on ${r.device_label ?? 'the unnamed device'}? That device is signed out immediately.`}
            confirmLabel={r.current ? 'Confirm sign out' : 'Confirm revoke'}
            busyLabel="Working…"
            busy={busy}
            onConfirm={() => void revoke(r)}
            onCancel={() => setRevokingId(null)}
          />
        );
      })()}
    </div>
  );
}
