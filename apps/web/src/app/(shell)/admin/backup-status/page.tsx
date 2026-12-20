'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, DeletedBadge, DetailsDialog, InlineDeleteConfirm,
  ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';

// Backup Status (SaaS Admin options item 8, Phase C). There is no
// backup integration in the API, so this screen shows ONLY manual
// check records a SaaS Admin recorded here, with an honest
// unknown/alert state when a kind has no fresh ok record. It never
// claims a backup ran on its own.

type Kind = 'backup' | 'wal' | 'restore_test';
type CheckStatus = 'ok' | 'failed' | 'unknown';

interface Latest {
  kind: Kind; status: CheckStatus; checkedAt: string;
  sizeBytes: number | null; note: string | null; recordedByName: string | null;
}
interface KindState { kind: Kind; label: string; latest: Latest | null; ageHours: number | null; alert: string | null }
interface BackupStatus {
  state: 'ok' | 'alert' | 'unknown';
  kinds: KindState[]; alerts: string[];
  integration: { configured: boolean; detail: string };
  generatedAt: string;
}
interface CheckRow {
  id: string; kind: Kind; status: CheckStatus; checked_at: string;
  size_bytes: string | number | null; note: string | null;
  created_at: string; deleted_at: string | null; delete_reason: string | null;
  recorded_by_name: string | null;
}

const KIND_LABEL: Record<Kind, string> = { backup: 'Backup', wal: 'WAL archiving', restore_test: 'Restore test' };
const inputStyle: React.CSSProperties = { width: '100%' };

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function fmtSize(bytes: number | string | null) {
  if (bytes === null || bytes === undefined) return '—';
  const n = Number(bytes);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
function statusBadge(status: CheckStatus) {
  if (status === 'ok') return <ToneBadge tone="ok">OK</ToneBadge>;
  if (status === 'failed') return <ToneBadge tone="danger">Failed</ToneBadge>;
  return <ToneBadge tone="muted">Unknown</ToneBadge>;
}
function localInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function BackupStatusPage() {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [checks, setChecks] = useState<CheckRow[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>('backup');
  const [result, setResult] = useState<CheckStatus>('ok');
  const [checkedAt, setCheckedAt] = useState(() => localInputValue(new Date()));
  const [sizeMb, setSizeMb] = useState('');
  const [note, setNote] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, rows] = await Promise.all([
        api<BackupStatus>('/admin/backup-status'),
        api<CheckRow[]>(`/admin/backup-status/checks${showDeleted ? '?includeDeleted=true' : ''}`),
      ]);
      setStatus(s);
      setChecks(rows);
      setError('');
    } catch (err: any) { setError(err.message ?? String(err)); }
  }, [showDeleted]);

  useEffect(() => { void load(); }, [load]);

  const pager = useRecordPager(checks ?? [], (r) => [
    KIND_LABEL[r.kind], r.status, r.note ?? '', r.recorded_by_name ?? '', fmtWhen(r.checked_at),
  ].join(' '));
  const details = detailsId ? (checks ?? []).find((r) => r.id === detailsId) ?? null : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const when = new Date(checkedAt);
    if (!checkedAt || Number.isNaN(when.getTime())) { setFormError('Checked at: enter a valid date and time'); return; }
    if (when.getTime() > Date.now() + 5 * 60_000) { setFormError('Checked at: a check cannot be recorded in the future'); return; }
    let sizeBytes: number | null = null;
    if (sizeMb.trim()) {
      const mb = Number(sizeMb);
      if (!Number.isFinite(mb) || mb < 0) { setFormError('Size (MB): enter a number, 0 or more'); return; }
      sizeBytes = Math.round(mb * 1024 * 1024);
    }
    setBusy(true);
    try {
      await api('/admin/backup-status/checks', {
        method: 'POST',
        body: JSON.stringify({ kind, status: result, checkedAt: when.toISOString(), sizeBytes, note: note.trim() || null }),
      });
      setNote('');
      setSizeMb('');
      setCheckedAt(localInputValue(new Date()));
      await load();
    } catch (err: any) { setFormError(err.message ?? String(err)); }
    finally { setBusy(false); }
  };

  const remove = async (row: CheckRow) => {
    setDeleting(true);
    try {
      await api(`/admin/backup-status/checks/${row.id}`, {
        method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      setDeleteId(null);
      setDeleteReason('');
      await load();
    } catch (err: any) { setError(err.message ?? String(err)); }
    finally { setDeleting(false); }
  };

  const restore = async (row: CheckRow) => {
    try {
      await api(`/admin/backup-status/checks/${row.id}/restore`, { method: 'POST', body: '{}' });
      await load();
    } catch (err: any) { setError(err.message ?? String(err)); }
  };

  return (
    <div>
      <ShortcutGuide variant="form" />
      {error && <p className="gv-error">{error}</p>}
      {!status && !error && <ListLoading />}
      {status && (
        <>
          <SummaryStrip items={[
            {
              label: 'Overall',
              value: status.state === 'ok' ? 'OK' : status.state === 'unknown' ? 'Unknown' : 'Alert',
              tone: status.state === 'ok' ? 'approve' : status.state === 'unknown' ? 'dismiss' : 'reject',
            },
            ...status.kinds.map((k) => ({
              label: k.label,
              value: k.latest ? `${k.latest.status.toUpperCase()} · ${fmtWhen(k.latest.checkedAt)}` : 'No record',
              tone: !k.latest || k.alert ? 'reject' as const : 'approve' as const,
            })),
          ]} />
          {status.alerts.length > 0 && (
            <div className="gv-card" style={{ padding: '0.75rem 1rem', marginBottom: '1rem' }} role="alert">
              {status.alerts.map((a) => <p key={a} className="gv-error" style={{ margin: '0.15rem 0' }}>{a}</p>)}
            </div>
          )}
          <p className="gv-muted" style={{ margin: '0 0 1rem' }}>{status.integration.detail}</p>

          <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
            <h2 style={{ margin: '0 0 0.75rem' }}>Record a check</h2>
            {formError && <p className="gv-error">{formError}</p>}
            <form onSubmit={submit}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem' }}>
                <div className="gv-field">
                  <label>Kind</label>
                  <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} style={inputStyle}>
                    <option value="backup">Backup</option>
                    <option value="wal">WAL archiving</option>
                    <option value="restore_test">Restore test</option>
                  </select>
                </div>
                <div className="gv-field">
                  <label>Result</label>
                  <select value={result} onChange={(e) => setResult(e.target.value as CheckStatus)} style={inputStyle}>
                    <option value="ok">OK</option>
                    <option value="failed">Failed</option>
                    <option value="unknown">Unknown</option>
                  </select>
                </div>
                <div className="gv-field">
                  <label>Checked at</label>
                  <input type="datetime-local" value={checkedAt} onChange={(e) => setCheckedAt(e.target.value)} style={inputStyle} />
                </div>
                <div className="gv-field">
                  <label>Size (MB)</label>
                  <input inputMode="decimal" value={sizeMb} onChange={(e) => setSizeMb(e.target.value)} style={inputStyle} placeholder="Optional" />
                </div>
                <div className="gv-field">
                  <label>Note</label>
                  <input value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} placeholder="Where it was checked" maxLength={500} />
                </div>
              </div>
              <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
                {busy ? 'Recording…' : 'Record Check'}
              </button>
            </form>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <h2 style={{ margin: 0, flex: '0 1 auto' }}>Check records</h2>
            <ShowDeletedToggle showDeleted={showDeleted} onToggle={() => setShowDeleted((v) => !v)} noun="check records" />
          </div>
          {checks && checks.length === 0 && <ListEmpty>No backup check records yet.</ListEmpty>}
          {checks && checks.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="check records" />
                </div>
                <ListExportButtons
                  title="Backup Check Records"
                  rows={pager.filteredRows}
                  criteria={pager.query ? `Search: "${pager.query}"` : undefined}
                  columns={[
                    { header: 'Checked at', value: (r) => r.checked_at, kind: 'date', width: 18 },
                    { header: 'Kind', value: (r) => KIND_LABEL[r.kind], width: 16 },
                    { header: 'Result', value: (r) => r.status.toUpperCase(), width: 12 },
                    { header: 'Size', value: (r) => fmtSize(r.size_bytes), width: 14 },
                    { header: 'Note', value: (r) => r.note, width: 40 },
                    { header: 'Recorded by', value: (r) => r.recorded_by_name, width: 24 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead><tr><th>Checked at</th><th>Kind</th><th>Result</th><th>Size</th><th>Note</th><th>Recorded by</th><th>Action</th></tr></thead>
                  <tbody>
                    {pager.pageRows.map((r) => (
                      <Fragment key={r.id}>
                        <tr>
                          <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(r.checked_at)}</td>
                          <td>{KIND_LABEL[r.kind]} {r.deleted_at && <DeletedBadge />}</td>
                          <td>{statusBadge(r.status)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{fmtSize(r.size_bytes)}</td>
                          <td>{r.note ?? <span className="gv-muted">—</span>}</td>
                          <td>{r.recorded_by_name ?? <span className="gv-muted">—</span>}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {deleteId === r.id && !r.deleted_at ? (
                              <InlineDeleteConfirm
                                impact={`Deleting this ${KIND_LABEL[r.kind].toLowerCase()} check record removes it from the status calculation. It can be restored from Show deleted.`}
                                reason={deleteReason}
                                onReasonChange={setDeleteReason}
                                onConfirm={() => void remove(r)}
                                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                                busy={deleting}
                                reasonLabel="Reason for deleting this check record"
                              />
                            ) : (
                              <>
                                <ActionButton action="details" onClick={() => setDetailsId(r.id)}>Details</ActionButton>
                                {r.deleted_at ? (
                                  <ActionButton action="restore" onClick={() => void restore(r)}>Restore</ActionButton>
                                ) : (
                                  <ActionButton action="delete" onClick={() => { setDeleteId(r.id); setDeleteReason(''); }}>Delete</ActionButton>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      {details && (
        <DetailsDialog
          title={`${KIND_LABEL[details.kind]} check`}
          badge={statusBadge(details.status)}
          onClose={() => setDetailsId(null)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Checked at: </span>{fmtWhen(details.checked_at)}</span>
            <span><span className="gv-muted">Kind: </span>{KIND_LABEL[details.kind]}</span>
            <span><span className="gv-muted">Result: </span>{details.status.toUpperCase()}</span>
            <span><span className="gv-muted">Size: </span>{fmtSize(details.size_bytes)}</span>
            <span><span className="gv-muted">Note: </span>{details.note ?? '—'}</span>
            <span><span className="gv-muted">Recorded by: </span>{details.recorded_by_name ?? '—'}</span>
            {details.deleted_at && (
              <span><span className="gv-muted">Deleted: </span>{fmtWhen(details.deleted_at)} — {details.delete_reason ?? '—'}</span>
            )}
          </div>
        </DetailsDialog>
      )}
    </div>
  );
}
