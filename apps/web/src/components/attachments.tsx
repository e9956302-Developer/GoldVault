'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, apiRaw } from '@/lib/api';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Attachments (spec 9.8) — shared list / upload / delete wiring for the
// generic attachments API. Files are streamed through the API with the
// bearer token (GET /attachments/:id/file) and shown via object URLs,
// which are revoked on unmount or replacement.

export interface AttachmentRow {
  id: string;
  entity_table: string;
  entity_id: string;
  kind: string;
  file_name: string;
  mime_type: string;
  size_bytes: number | string;
  caption: string | null;
  created_at: string;
}

export function listAttachments(entityTable: string, entityId: string) {
  return api<AttachmentRow[]>(
    `/attachments?entityTable=${encodeURIComponent(entityTable)}&entityId=${encodeURIComponent(entityId)}`,
  );
}

export async function uploadAttachment(
  entityTable: string,
  entityId: string,
  kind: string,
  file: File,
  caption?: string,
) {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('entityTable', entityTable);
  fd.append('entityId', entityId);
  fd.append('kind', kind);
  if (caption) fd.append('caption', caption);
  const res = await apiRaw('/attachments', { method: 'POST', body: fd });
  return res.json().catch(() => ({}));
}

export function deleteAttachment(id: string, reason: string) {
  return api(`/attachments/${id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
}

export function AttachmentThumb({ att }: { att: AttachmentRow }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isImage = (att.mime_type ?? '').startsWith('image/');
  useEffect(() => {
    if (!isImage) return;
    let live = true;
    let obj: string | null = null;
    (async () => {
      try {
        const res = await apiRaw(`/attachments/${att.id}/file`);
        const blob = await res.blob();
        obj = URL.createObjectURL(blob);
        if (live) setUrl(obj);
        else URL.revokeObjectURL(obj);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [att.id, isImage]);

  const box: React.CSSProperties = {
    width: '7rem',
    height: '6rem',
    objectFit: 'cover',
    borderRadius: 'var(--gv-radius)',
    border: '1px solid var(--gv-line)',
    background: 'var(--gv-bg)',
  };
  const centered: React.CSSProperties = {
    ...box,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0.4rem',
    textAlign: 'center',
    fontSize: '0.78rem',
    overflow: 'hidden',
  };
  if (!isImage) return <div style={centered} className="gv-muted">{att.file_name}</div>;
  if (failed) return <div style={centered} className="gv-muted">Photo unavailable</div>;
  if (!url) return <WaitState size="md" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={att.caption ?? att.file_name} style={box} />;
}

export function AttachmentsSection({
  entityTable,
  entityId,
  uploadKind = 'photo',
  heading = 'Photos',
}: {
  entityTable: string;
  entityId: string;
  uploadKind?: string;
  heading?: string;
}) {
  const [rows, setRows] = useState<AttachmentRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    try {
      setRows(await listAttachments(entityTable, entityId));
    } catch (err: any) {
      setError(err.message);
    }
  }, [entityTable, entityId]);

  useEffect(() => {
    load();
  }, [load]);

  async function doUpload() {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      await uploadAttachment(entityTable, entityId, uploadKind, file);
      setFile(null);
      setFileKey((k) => k + 1);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function doDelete(id: string) {
    if (reason.trim().length < 3) {
      setError('A delete reason of at least 3 characters is required.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await deleteAttachment(id, reason.trim());
      setDeletingId(null);
      setReason('');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: '1rem' }}>
      <h5 style={{ margin: '0 0 0.5rem' }}>{heading}</h5>
      {error && <p className="gv-error">{error}</p>}
      {rows === null && <WaitState size="md" />}
      {rows !== null && rows.length === 0 && <p className="gv-muted">No files attached.</p>}
      {rows !== null && rows.length > 0 && (
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          {rows.map((a) => (
            <div key={a.id} style={{ width: '7rem' }}>
              <AttachmentThumb att={a} />
              <div className="gv-muted" style={{ fontSize: '0.78rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.file_name}>
                {a.caption ?? a.file_name}
              </div>
              {deletingId === a.id ? (
                <div style={{ marginTop: '0.25rem' }}>
                  <input
                    autoFocus
                    placeholder="Reason (required)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    style={{ width: '100%', padding: '0.35rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', marginBottom: '0.25rem' }}
                  />
                  <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(a.id)}>Confirm</button>{' '}
                  <button type="button" className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                </div>
              ) : (
                <button
                  type="button"
                  className="gv-btn-secondary"
                  style={{ marginTop: '0.25rem' }}
                  onClick={() => {
                    setDeletingId(a.id);
                    setReason('');
                    setError('');
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
        <input
          key={fileKey}
          type="file"
          accept="image/*"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <button type="button" className="gv-btn-secondary" disabled={busy || !file} onClick={doUpload}>
          {busy ? <><VaultWheel size="sm" /> Uploading…</> : 'Upload photo'}
        </button>
      </div>
    </div>
  );
}
