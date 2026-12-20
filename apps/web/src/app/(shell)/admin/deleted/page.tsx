'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SearchSelect } from '@/components/search-select';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  ListEmpty, ListLoading,
} from '@/components/record-actions';

// Deleted-records console (SB4; adoption A18, Team Lead scope ruling):
// soft-deleted PLATFORM + MASTER records across companies, with restore.
// Transaction documents are not listed here — their correction path is the
// paired Return design, not a restore. Restore asks for confirmation in
// the pop-up window (rule 14) and refreshes the list afterwards.
// Existing panel follows the Existing Plans pattern (owner, 10 Dec 2026);
// this page IS the deleted view, so it carries no Show-deleted toggle.

interface DeletedSummary {
  by_type: Record<string, number | string> | { entity?: string; type?: string; count: number | string }[];
  total: number | string;
  deleted_this_week: number | string;
  deleted_today: number | string;
  with_reason: number | string;
}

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
  { value: 'party_types', label: 'Party types' },
  { value: 'expense_types', label: 'Expense types' },
  { value: 'roles', label: 'Roles' },
  { value: 'stock_items', label: 'Stock items (tags)' },
  { value: 'print_templates', label: 'Print templates' },
  { value: 'trial_requests', label: 'Trial requests' },
];

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function DeletedRecordsPage() {
  const [entity, setEntity] = useState('companies');
  const [records, setRecords] = useState<DeletedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Server aggregate (true totals past the list's 200 cap); null while
  // loading or if the endpoint is unavailable — then the strip falls
  // back to figures over the loaded records, as before.
  const [agg, setAgg] = useState<DeletedSummary | null>(null);
  const [aggFailed, setAggFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setConfirmId(null);
    setDetailsId(null);
    try {
      const res = await api<{ entity: string; records: DeletedRow[] }>(`/admin/deleted?entity=${entity}`);
      setRecords(res.records);
      api<DeletedSummary>('/admin/deleted/summary')
        .then((s) => { setAgg(s); setAggFailed(false); })
        .catch(() => { setAgg(null); setAggFailed(true); });
    } catch (err: any) {
      setError(err.message);
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [entity]);

  useEffect(() => { load(); }, [load]);

  const entityLabel = ENTITIES.find((e) => e.value === entity)?.label ?? entity;

  const confirmRow = records.find((r) => r.id === confirmId) ?? null;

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
      setDetailsId(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
      setConfirmId(null);
    }
  }

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function rowActions(row: DeletedRow) {
    return (
      <ActionButton action="restore" disabled={busy} onClick={() => setConfirmId(row.id)}>
        Restore
      </ActionButton>
    );
  }

  const detailsRow = detailsId ? records.find((r) => r.id === detailsId) ?? null : null;

  // Summary strip: server aggregate when available (selected-type
  // count from by_type, the rest across all types); fallback is the
  // previous figures over the loaded records of the selected type.
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const deletedAt = (r: DeletedRow) => new Date(r.deleted_at).getTime();
  const byTypeCount = agg
    ? Array.isArray(agg.by_type)
      ? Number(agg.by_type.find((x) => (x.entity ?? x.type) === entity)?.count ?? 0)
      : Number(agg.by_type[entity] ?? 0)
    : records.length;
  const summaryItems = agg
    ? [
        { label: `${entityLabel} deleted`, value: byTypeCount, tone: 'delete' },
        { label: 'Total deleted', value: Number(agg.total) || 0, tone: 'ledger' },
        { label: 'Deleted this week', value: Number(agg.deleted_this_week) || 0, tone: 'discard' },
        { label: 'Deleted today', value: Number(agg.deleted_today) || 0, tone: 'reject' },
        { label: 'With reason', value: Number(agg.with_reason) || 0, tone: 'history' },
      ]
    : [
        { label: `${entityLabel} deleted`, value: records.length, tone: 'delete' },
        { label: 'Deleted this week', value: records.filter((r) => deletedAt(r) >= weekAgo).length, tone: 'discard' },
        { label: 'Deleted today', value: records.filter((r) => deletedAt(r) >= startOfToday).length, tone: 'reject' },
        { label: 'With reason', value: records.filter((r) => r.delete_reason?.trim()).length, tone: 'history' },
      ];

  return (
    <div>
      <ShortcutGuide variant="list" />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <div className="gv-field" style={{ maxWidth: '20rem' }}>
        <label htmlFor="entity-picker">Record type</label>
        <SearchSelect
          ariaLabel="Record type"
          emptyText="No record type found"
          allowClear={false}
          value={entity}
          options={ENTITIES.map((e) => ({ id: e.value, label: e.label, searchText: e.label }))}
          onChange={setEntity}
        />
      </div>

      {!error && <SummaryStrip loading={loading || (!agg && !aggFailed)} items={summaryItems} />}

      {loading ? (
        <ListLoading />
      ) : records.length === 0 ? (
        <ListEmpty>No deleted records of this type.</ListEmpty>
      ) : (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="deleted records" />
          </div>
          <ListExportButtons
            title={`Deleted Records — ${entityLabel}`}
            rows={pager.filteredRows}
            criteria={[
              `Record type: ${entityLabel}`,
              pager.query && `Search: "${pager.query}"`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Record', value: (r) => r.display_name, width: 34 },
              { header: 'Company', value: (r) => r.company_name, width: 28 },
              { header: 'Deleted by', value: (r) => r.deleted_by_name, width: 24 },
              { header: 'Deleted', value: (r) => r.deleted_at, kind: 'date', width: 16 },
              { header: 'Reason', value: (r) => r.delete_reason, width: 40 },
            ]}
          />
        </div>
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
                    <ActionButton action="details" onClick={() => setDetailsId(row.id)}>
                      Details
                    </ActionButton>
                    {rowActions(row)}
                  </td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
        </div>
        </>
      )}

      {confirmRow && (
        <ConfirmAction
          title="Restore record"
          impact={`Restoring ${confirmRow.display_name} (${entityLabel}${confirmRow.company_name ? `, ${confirmRow.company_name}` : ''}) returns it to the live records exactly as it was when deleted.`}
          confirmLabel="Confirm restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void restore(confirmRow.id)}
          onCancel={() => setConfirmId(null)}
        />
      )}
      {detailsRow && (
        <DetailsDialog
          title={detailsRow.display_name}
          badge={<DeletedBadge />}
          onClose={() => setDetailsId(null)}
          actions={rowActions(detailsRow)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Record: </span>{detailsRow.display_name}</span>
            <span><span className="gv-muted">Type: </span>{entityLabel}</span>
            <span><span className="gv-muted">Company: </span>{detailsRow.company_name ?? '—'}</span>
            <span><span className="gv-muted">Deleted by: </span>{detailsRow.deleted_by_name ?? '—'}</span>
            <span><span className="gv-muted">Deleted: </span>{fmtWhen(detailsRow.deleted_at)}</span>
            <span><span className="gv-muted">Reason: </span>{detailsRow.delete_reason ?? 'No reason recorded'}</span>
          </div>
        </DetailsDialog>
      )}
    </div>
  );
}
