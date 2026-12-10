'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import {
  ACTION_COLORS, ActionButton, ActionStack, DetailsRow, IconEye, IconRestore,
  ListEmpty, ListLoading, useEscapeClose,
} from '@/components/record-actions';

// Deleted-records console (SB4; adoption A18, Team Lead scope ruling):
// soft-deleted PLATFORM + MASTER records across companies, with restore.
// Transaction documents are not listed here — their correction path is the
// paired Return design, not a restore. Restore asks for an inline
// confirmation (no modal) and refreshes the list afterwards.
// Existing panel follows the Existing Plans pattern (owner, 10 Dec 2026);
// this page IS the deleted view, so it carries no Show-deleted toggle.

interface DeletedRow {
  id: string;
  display_name: string;
  company_name: string | null;
  deleted_at: string;
  delete_reason: string | null;
  deleted_by_name: string | null;
}

const ENTITIES: { value: string; label: string }[] = [
  { value: 'companies', label: 'Companies' },
  { value: 'plans', label: 'Plans' },
  { value: 'branches', label: 'Branches' },
  { value: 'parties', label: 'Parties' },
  { value: 'products', label: 'Products' },
  { value: 'categories', label: 'Product categories' },
  { value: 'counters', label: 'Counters' },
  { value: 'employees', label: 'Login accounts (staff & owners)' },
];

const controlStyle: React.CSSProperties = {
  padding: '0.55rem 0.7rem',
  border: '1px solid var(--gv-line)',
  borderRadius: 'var(--gv-radius)',
  fontSize: '1rem',
  background: 'var(--gv-surface)',
  color: 'var(--gv-ink)',
};

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function DeletedRecordsPage() {
  const [entity, setEntity] = useState('companies');
  const [records, setRecords] = useState<DeletedRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setConfirmId(null);
    setDetailsId(null);
    try {
      const res = await api<{ entity: string; records: DeletedRow[] }>(`/admin/deleted?entity=${entity}`);
      setRecords(res.records);
    } catch (err: any) {
      setError(err.message);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [entity]);

  useEffect(() => { load(); }, [load]);

  useEscapeClose(detailsId !== null, () => setDetailsId(null));
  useEscapeClose(confirmId !== null, () => setConfirmId(null));

  const entityLabel = ENTITIES.find((e) => e.value === entity)?.label ?? entity;

  const pager = useRecordPager(records, (r) => [
    r.display_name, entityLabel, r.company_name ?? '', r.delete_reason ?? '',
    r.deleted_by_name ?? '', fmtWhen(r.deleted_at),
  ].join(' '));

  async function restore(id: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/deleted/${entity}/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Record restored.');
      setConfirmId(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>Deleted Records</h2>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <div className="gv-field" style={{ maxWidth: '20rem' }}>
        <label htmlFor="entity-picker">Record type</label>
        <select
          id="entity-picker"
          style={controlStyle}
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
        >
          {ENTITIES.map((e) => (
            <option key={e.value} value={e.value}>{e.label}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <ListLoading />
      ) : records.length === 0 ? (
        <ListEmpty>No deleted records of this type.</ListEmpty>
      ) : (
        <>
        <RecordPagerBar pager={pager} noun="deleted records" />
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th>Record</th>
              <th>Company</th>
              <th>Deleted by</th>
              <th>Deleted</th>
              <th>Reason</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {pager.pageRows.map((row) => (
              <Fragment key={row.id}>
                <tr>
                  <td>
                    <strong>{row.display_name}</strong>
                    <div className="gv-muted">{entityLabel}</div>
                  </td>
                  <td>{row.company_name ?? <span className="gv-muted">—</span>}</td>
                  <td>{row.deleted_by_name ?? <span className="gv-muted">—</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(row.deleted_at)}</td>
                  <td>
                    {row.delete_reason
                      ? <span title={row.delete_reason}>{row.delete_reason.length > 60 ? `${row.delete_reason.slice(0, 60)}…` : row.delete_reason}</span>
                      : <span className="gv-muted">—</span>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {confirmId === row.id ? (
                      <div style={{ minWidth: 'min(16rem, 70vw)', maxWidth: '22rem', whiteSpace: 'normal' }}>
                        <p style={{ margin: '0 0 0.45rem' }}>
                          Restore {row.display_name}? It returns to the live records exactly as it was when deleted.
                        </p>
                        <ActionStack>
                          <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => void restore(row.id)}>
                            {busy ? 'Restoring…' : 'Confirm restore'}
                          </ActionButton>
                          <ActionButton color={ACTION_COLORS.cancel} disabled={busy} onClick={() => setConfirmId(null)}>
                            Cancel
                          </ActionButton>
                        </ActionStack>
                      </div>
                    ) : (
                      <>
                        <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === row.id ? null : row.id)}>
                          <IconEye />
                          {detailsId === row.id ? 'Close' : 'Details'}
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.restore} disabled={busy} onClick={() => setConfirmId(row.id)}>
                          <IconRestore />
                          Restore
                        </ActionButton>
                      </>
                    )}
                  </td>
                </tr>
                {detailsId === row.id && (
                  <DetailsRow colSpan={6}>
                    <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                      <span><span className="gv-muted">Record: </span>{row.display_name}</span>
                      <span><span className="gv-muted">Type: </span>{entityLabel}</span>
                      <span><span className="gv-muted">Company: </span>{row.company_name ?? '—'}</span>
                      <span><span className="gv-muted">Deleted by: </span>{row.deleted_by_name ?? '—'}</span>
                      <span><span className="gv-muted">Deleted: </span>{fmtWhen(row.deleted_at)}</span>
                      <span><span className="gv-muted">Reason: </span>{row.delete_reason ?? 'No reason recorded'}</span>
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
