'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

// Company Audit Log (three-part structure Part 2; REQ-140): the company's
// deletion/editing logs — every create/edit/delete/restore recorded by the
// append-only audit log, filterable by branch, employee, record type,
// action and date range. Read-only; requires the audit.view right.

interface AuditRow {
  id: string; created_at: string; branch_id: string | null; branch_name: string | null;
  employee_id: string | null; employee_name: string | null; entity_table: string;
  entity_id: string | null; document_no: string | null; action: string;
  field_name: string | null; old_value: string | null; new_value: string | null;
  reason: string | null; ip_address: string | null;
}
interface Branch { id: string; name: string }
interface Staff { id: string; full_name: string }

const ENTITY_TABLES = [
  'parties', 'products', 'branches', 'employees', 'roles', 'print_templates',
  'gold_cash_documents', 'gold_cast_documents', 'gold_cast_jewellery_documents',
  'jewellery_order_documents', 'jewellery_receive_documents', 'old_gold_purchase_documents',
  'sales_documents', 'expense_documents', 'gold_conversion_documents', 'stock_conversion_documents',
  'inter_branch_documents', 'counter_transfer_documents', 'melting_documents', 'repair_documents',
  'workshop_documents', 'payroll_documents', 'counter_sessions', 'companies',
];
const ACTIONS = ['create', 'edit', 'delete', 'restore', 'post', 'return', 'reset_password', 'reset_totp', 'restore_sample', 'login', 'finalise'];

const inputStyle: React.CSSProperties = { width: '100%' };
const selectStyle: React.CSSProperties = { width: '100%' };

function fmtWhen(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [branchId, setBranchId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [entityTable, setEntityTable] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState<number>(() => {
    if (typeof window === 'undefined') return 20;
    const saved = Number(window.localStorage.getItem('gv-page-size'));
    return [10, 20, 50, 100].includes(saved) ? saved : 20;
  });
  const LIMIT = pageSize;

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
      } catch { /* filters simply stay branch-less */ }
      try {
        const list = await api<Staff[]>('/company/staff');
        setStaff(list);
      } catch { /* employee filter optional */ }
    })();
  }, []);

  const load = useCallback(async (off: number) => {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      if (employeeId) qs.set('employeeId', employeeId);
      if (entityTable) qs.set('entityTable', entityTable);
      if (action) qs.set('action', action);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (search.trim()) qs.set('search', search.trim());
      qs.set('limit', String(LIMIT));
      qs.set('offset', String(off));
      const res = await api<{ rows: AuditRow[]; total: number }>(`/company/audit-log?${qs.toString()}`);
      setRows(res.rows);
      setTotal(res.total);
      setOffset(off);
      setError('');
    } catch (err: any) { setError(err.message ?? String(err)); }
    finally { setBusy(false); }
  }, [branchId, employeeId, entityTable, action, from, to, search, LIMIT]);

  useEffect(() => { void load(0); }, [load]);

  return (
    <div>
      <ShortcutGuide variant="list" />
      {error && <p className="gv-error">{error}</p>}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Branch</label>
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} style={selectStyle}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Employee</label>
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} style={selectStyle}>
              <option value="">All employees</option>
              {staff.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Record type</label>
            <select value={entityTable} onChange={(e) => setEntityTable(e.target.value)} style={selectStyle}>
              <option value="">All types</option>
              {ENTITY_TABLES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Action</label>
            <select value={action} onChange={(e) => setAction(e.target.value)} style={selectStyle}>
              <option value="">All actions</option>
              {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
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

      <div className="gv-pager">
        <input
          className="gv-pager-search"
          type="search"
          data-hotkey="search"
          placeholder="Search…"
          aria-label="Search records"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="spacer" />
        <label className="gv-pager-size">
          Per page{' '}
          <select
            value={pageSize}
            aria-label="Records per page"
            onChange={(e) => {
              const n = Number(e.target.value);
              setPageSize(n);
              try { window.localStorage.setItem('gv-page-size', String(n)); } catch { /* private mode */ }
            }}
          >
            {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>

      {busy && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No log entries match these filters.</p>}
      {rows && rows.length > 0 && (
        <>
          <p className="gv-muted">{total} entr{total === 1 ? 'y' : 'ies'} · showing {offset + 1}–{offset + rows.length}</p>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>When</th><th>Who</th><th>Branch</th><th>Record</th><th>Action</th><th>Field</th><th>Change</th><th>Reason</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(r.created_at)}</td>
                    <td>{r.employee_name ?? '—'}</td>
                    <td>{r.branch_name ?? '—'}</td>
                    <td>{r.document_no ?? r.entity_table}</td>
                    <td>{r.action}</td>
                    <td>{r.field_name ?? '—'}</td>
                    <td>{r.field_name ? `${r.old_value ?? '—'} → ${r.new_value ?? '—'}` : (r.new_value ?? '—')}</td>
                    <td>{r.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button type="button" className="gv-btn-secondary" disabled={busy || offset === 0} onClick={() => void load(Math.max(0, offset - LIMIT))}>Previous</button>
            <button type="button" className="gv-btn-secondary" disabled={busy || offset + rows.length >= total} onClick={() => void load(offset + LIMIT)}>Next</button>
          </div>
        </>
      )}
    </div>
  );
}
