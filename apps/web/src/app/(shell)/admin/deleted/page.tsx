'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';

// Deleted-records console (SB4; adoption A18, Team Lead scope ruling):
// soft-deleted PLATFORM + MASTER records across companies, with restore.
// Transaction documents are not listed here — their correction path is the
// paired Return design, not a restore. Restore asks for an inline
// confirmation (no modal) and refreshes the list afterwards.

interface DeletedRow {
  id: string;
  display_name: string;
  company_name: string | null;
  deleted_at: string;
  delete_reason: string | null;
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

export default function DeletedRecordsPage() {
  const [entity, setEntity] = useState('companies');
  const [records, setRecords] = useState<DeletedRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setConfirmId(null);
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

  const pager = useRecordPager(records, (r) => [
    r.display_name, r.company_name ?? '', r.delete_reason ?? '',
    new Date(r.deleted_at).toLocaleString(),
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
        <p className="gv-muted">Loading…</p>
      ) : records.length === 0 ? (
        <p className="gv-muted">No deleted records of this type.</p>
      ) : (
        <>
        <RecordPagerBar pager={pager} noun="deleted records" />
        <div className="gv-table-wrap">
        <table className="gv-table">
          <thead>
            <tr>
              <th>Record</th>
              <th>Company</th>
              <th>Deleted</th>
              <th>Reason</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {pager.pageRows.map((row) => (
              <tr key={row.id}>
                <td>{row.display_name}</td>
                <td>{row.company_name ?? <span className="gv-muted">—</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {new Date(row.deleted_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </td>
                <td>{row.delete_reason ?? <span className="gv-muted">—</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {confirmId === row.id ? (
                    <>
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => restore(row.id)}>
                        Confirm restore
                      </button>{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => setConfirmId(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="gv-btn-secondary" disabled={busy} onClick={() => setConfirmId(row.id)}>
                      Restore
                    </button>
                  )}
                </td>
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
