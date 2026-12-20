'use client';

// Full notification history (Batch 0, plan §5): one route for all
// three panels, content scoped server-side to the signed-in user.
// Record-list pattern: universal search pager above a gv-table,
// vertical colourful action stack, soft delete + Show-deleted
// restore, confirmations in the shared pop-up (Rule 14). Rows are
// fetched in full and searched/paged client-side; the
// All/Unread and type filters are server-side query parameters.
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import {
  ActionButton, ActionStack, ConfirmAction, DeletedBadge,
  InlineDeleteConfirm,
  ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge, useEscapeClose,
} from '@/components/record-actions';
import { toneColor, toneWord, type NotificationItem } from '@/components/notification-bell';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { SearchSelect } from '@/components/search-select';

interface NotificationType { type_key: string; label: string }

export default function NotificationsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<NotificationItem[] | null>(null);
  const [types, setTypes] = useState<NotificationType[]>([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [stateFilter, setStateFilter] = useState<'all' | 'unread'>('all');
  const [typeFilter, setTypeFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<NotificationItem | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoring, setRestoring] = useState<NotificationItem | null>(null);

  const typeLabel = useCallback(
    (key: string) => types.find((t) => t.type_key === key)?.label ?? key,
    [types],
  );

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: '10000' });
    if (showDeleted) params.set('deleted', '1');
    if (!showDeleted && stateFilter === 'unread') params.set('unread', '1');
    if (typeFilter) params.set('type', typeFilter);
    try {
      setRows(await api<NotificationItem[]>(`/notifications?${params.toString()}`));
    } catch (err: any) {
      setError(err.message);
      setRows([]);
    }
  }, [showDeleted, stateFilter, typeFilter]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<NotificationType[]>('/notifications/types')
      .then((t) => setTypes(Array.isArray(t) ? t : []))
      .catch(() => { /* type column falls back to type_key */ });
  }, []);

  const pager = useRecordPager(rows ?? [], (n) => [
    n.title, n.body ?? '', typeLabel(n.type_key), n.type_key, toneWord(n.tone),
    n.read_at ? 'Read' : 'Unread', new Date(n.created_at).toLocaleString(),
  ].join(' '));

  // Shortcut keys (owner scheme, 15 Dec 2026): view-only list, so no
  // F2 New/Save — F8 focuses the search, Esc clears it (an open
  // pop-up closes first; the helper stands aside while one is open).
  useExistingShortcuts({ active: true });

  useEscapeClose(deleting !== null || restoring !== null, () => {
    setDeleting(null);
    setRestoring(null);
  });

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const markAllRead = () => act(async () => {
    await api('/notifications/read-all', { method: 'POST', body: '{}' });
    setNotice('All notifications marked read.');
  });

  const openItem = (n: NotificationItem) => act(async () => {
    if (!n.read_at) await api(`/notifications/${n.id}/read`, { method: 'POST', body: '{}' });
    if (n.link_path) router.push(n.link_path);
  });

  const toggleRead = (n: NotificationItem) => act(async () => {
    await api(`/notifications/${n.id}/${n.read_at ? 'unread' : 'read'}`, { method: 'POST', body: '{}' });
  });

  const doDelete = () => {
    if (!deleting) return;
    const target = deleting;
    void act(async () => {
      // api() sends a JSON body with DELETE; the reason rides along
      // for the audit trail (the API may ignore it).
      await api(`/notifications/${target.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      setDeleting(null);
      setDeleteReason('');
      setNotice('Notification deleted. It can be restored from Show deleted.');
    });
  };

  const doRestore = () => {
    if (!restoring) return;
    const target = restoring;
    void act(async () => {
      await api(`/notifications/${target.id}/restore`, { method: 'POST', body: '{}' });
      setRestoring(null);
      setNotice('Notification restored.');
    });
  };

  return (
    <div>
      {rows !== null && rows.length > 0 && <EmployeeGuide mode="view" />}
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success className="gv-ok">{notice}</p>}
      <div className="gv-card" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted notifications' : 'Existing notifications'}</h3>
          <span className="spacer" style={{ flex: 1 }} />
          <label>
            State{' '}
            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value as 'all' | 'unread')}
              disabled={showDeleted}
              aria-label="Filter by state"
            >
              <option value="all">All</option>
              <option value="unread">Unread</option>
            </select>
          </label>
          <label>
            Type{' '}
            <span style={{ display: 'inline-block', verticalAlign: 'middle', width: 'min(14rem, 70vw)' }}>
              <SearchSelect
                ariaLabel="Filter by type"
                placeholder="All types"
                emptyText="No type found"
                value={typeFilter}
                options={types.map((t) => ({ id: t.type_key, label: t.label, searchText: `${t.type_key.replace(/_/g, ' ')} ${t.label}` }))}
                onChange={setTypeFilter}
              />
            </span>
          </label>
          {!showDeleted && (
            <button type="button" className="gv-btn-secondary" onClick={() => void markAllRead()} disabled={busy}>
              Mark all read
            </button>
          )}
          <ShowDeletedToggle
            showDeleted={showDeleted}
            noun="notifications"
            onToggle={() => {
              setShowDeleted((v) => !v);
              setDeleting(null);
              setRestoring(null);
            }}
          />
        </div>
        {rows === null && <ListLoading />}
        {rows !== null && rows.length === 0 && (
          <ListEmpty>{showDeleted ? 'No deleted notifications.' : 'No notifications yet.'}</ListEmpty>
        )}
        {rows !== null && rows.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="notifications" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted notifications' : 'Existing notifications'}
                rows={pager.filteredRows}
                criteria={[
                  pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
                  showDeleted ? 'Deleted records' : stateFilter === 'unread' ? 'State: Unread' : '',
                  typeFilter ? `Type: ${typeLabel(typeFilter)}` : '',
                ].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Notification', value: (n) => n.title, width: 36 },
                  { header: 'Message', value: (n) => n.body, width: 60 },
                  { header: 'Tone', value: (n) => toneWord(n.tone) },
                  { header: 'Type', value: (n) => typeLabel(n.type_key), width: 24 },
                  { header: 'When', value: (n) => n.created_at, kind: 'date' },
                  { header: 'State', value: (n) => (showDeleted ? 'Deleted' : n.read_at ? 'Read' : 'Unread') },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Notification</th><th>Type</th><th>When</th><th>State</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {pager.pageRows.map((n) => (
                    <tr key={n.id}>
                      <td>
                        <strong>{n.title}</strong>
                        {n.body && (
                          <>
                            <br />
                            <span className="gv-muted">{n.body}</span>
                          </>
                        )}
                        <br />
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                          <span className="gv-notif-dot" style={{ background: toneColor(n.tone), marginTop: 0 }} aria-hidden="true" />
                          <span style={{ color: toneColor(n.tone), fontWeight: 600, fontSize: '0.85rem' }}>{toneWord(n.tone)}</span>
                        </span>
                      </td>
                      <td>{typeLabel(n.type_key)}</td>
                      <td>{new Date(n.created_at).toLocaleString()}</td>
                      <td>
                        {showDeleted
                          ? <DeletedBadge />
                          : n.read_at
                            ? <ToneBadge tone="muted">Read</ToneBadge>
                            : <ToneBadge tone="ok">Unread</ToneBadge>}
                      </td>
                      <td>
                        <ActionStack>
                          {showDeleted ? (
                            <ActionButton action="restore" disabled={busy} onClick={() => setRestoring(n)}>
                              
                              Restore
                            </ActionButton>
                          ) : (
                            <>
                              {n.link_path && (
                                <ActionButton action="open" disabled={busy} onClick={() => void openItem(n)}>
                                  
                                  Open
                                </ActionButton>
                              )}
                              <ActionButton action={n.read_at ? 'markUnread' : 'markRead'} disabled={busy} onClick={() => void toggleRead(n)}>
                                                                {n.read_at ? 'Mark unread' : 'Mark read'}
                              </ActionButton>
                              <ActionButton
                                action="delete"
                                disabled={busy}
                                onClick={() => { setDeleting(n); setDeleteReason(''); }}
                              >
                                
                                Delete
                              </ActionButton>
                            </>
                          )}
                        </ActionStack>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {deleting && (
        <InlineDeleteConfirm
          impact={`Delete “${deleting.title}” — the record is kept and can be restored from Show deleted.`}
          reason={deleteReason}
          onReasonChange={setDeleteReason}
          onConfirm={doDelete}
          onCancel={() => setDeleting(null)}
          busy={busy}
          reasonLabel="Delete reason"
        />
      )}
      {restoring && (
        <ConfirmAction
          title="Restore notification"
          impact={`Restore “${restoring.title}” to your notifications?`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          onConfirm={doRestore}
          onCancel={() => setRestoring(null)}
          busy={busy}
        />
      )}
    </div>
  );
}
