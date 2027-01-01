'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { SearchSelect } from '@/components/search-select';
import { WaitState } from '@/components/vault-wheel';
import { ListExportButtons } from '@/components/list-export-buttons';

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
interface Branch { id: string; name: string; code?: string | null }
interface Staff { id: string; full_name: string }

// Full-audit Lane C: these lists must cover every entity_table /
// action the API actually writes to audit_log (a regression spec in
// apps/api/src/company-admin/audit-log-filters.spec.ts extracts the
// literals from the services and fails if one is missing here). The
// old list named two tables that do not exist
// (gold_conversion_documents, inter_branch_documents) and missed
// most masters, HR, visits, sharing and subscription records.
const ENTITY_TABLES = [
      'admin_announcement_reads', 'admin_announcements', 'admin_backup_checks',
      'admin_leads', 'admin_reminders', 'admin_support_ticket_replies',
      'admin_support_tickets',
  'advance_documents', 'attachments', 'attendance_records', 'bonus_entries',
  'branch_gold_rates', 'branch_subscriptions', 'branches', 'cash_counters',
  'companies', 'company_modules', 'company_subscriptions', 'conversion_documents',
  'cast_calculations', 'counter_sessions', 'counter_stock_transfers', 'counter_transfer_documents', 'crm_templates', 'customer_visits',
  'devices', 'employee_favourites', 'employee_rights', 'employees',
  'expense_documents', 'expense_types', 'gold_cash_documents', 'gold_cast_documents',
  'gold_cast_jewellery_documents', 'gold_expense_documents', 'hr_month_locks',
  'jewellery_order_documents', 'jewellery_receive_documents', 'melting_documents',
  'melting_receipts', 'message_log', 'notifications', 'old_gold_purchase_documents',
  'opening_balance_documents', 'opening_stock_documents', 'parties',
  'party_balance_transfer_requests', 'party_types',
  'payroll_documents', 'print_templates', 'product_categories', 'products',
  'repair_documents', 'roles', 'salary_history', 'sales_documents', 'sharing_grants',
  'stock_conversion_documents', 'stock_items', 'subscription_invoices',
  'subscription_payments', 'subscription_plans', 'transfer_documents',
  'trial_requests', 'workshop_documents', 'workshop_returns',
];
const ACTIONS = [
  'approve', 'assign', 'assign_counter', 'assign_plan_all', 'cancel', 'change_password',
  'complete', 'convert', 'counter_close', 'counter_open', 'create', 'delete', 'edit',
  'extend', 'import', 'login', 'logout', 'post', 'reactivate', 'read', 'reject',
  'reject_verification', 'reopen', 'reset_authenticator', 'reset_password', 'reset_totp',
  'restore', 'restore_sample', 'return', 'reverse', 'share', 'suspend',
  'totp_enrolled', 'totp_reset', 'unshare', 'update', 'verify',
  'visit_backfill', 'visit_close', 'visit_link', 'visit_reopen', 'visit_unlink',
];

const inputStyle: React.CSSProperties = { width: '100%' };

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

  // Export/Print cover ALL entries matching the filters, not the
  // visible server page: page through the API (500 per request).
  const fetchAllRows = useCallback(async (): Promise<AuditRow[]> => {
    const all: AuditRow[] = [];
    for (let off = 0; ; off += 500) {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      if (employeeId) qs.set('employeeId', employeeId);
      if (entityTable) qs.set('entityTable', entityTable);
      if (action) qs.set('action', action);
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (search.trim()) qs.set('search', search.trim());
      qs.set('limit', '500');
      qs.set('offset', String(off));
      const res = await api<{ rows: AuditRow[]; total: number }>(`/company/audit-log?${qs.toString()}`);
      all.push(...res.rows);
      if (all.length >= res.total || res.rows.length === 0) break;
    }
    return all;
  }, [branchId, employeeId, entityTable, action, from, to, search]);

  const exportCriteria = [
    branchId ? `Branch: ${branches.find((b) => b.id === branchId)?.name ?? branchId}` : '',
    employeeId ? `Employee: ${staff.find((e) => e.id === employeeId)?.full_name ?? employeeId}` : '',
    entityTable ? `Record type: ${entityTable}` : '',
    action ? `Action: ${action}` : '',
    from ? `From: ${from}` : '',
    to ? `To: ${to}` : '',
    search.trim() ? `Search: "${search.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  return (
    <div>
      <ShortcutGuide variant="list" />
      {error && <p className="gv-error">{error}</p>}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Branch</label>
            <SearchSelect
              ariaLabel="Branch"
              placeholder="All branches"
              emptyText="No branch found"
              value={branchId}
              options={branches.map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
              onChange={setBranchId}
            />
          </div>
          <div className="gv-field">
            <label>Employee</label>
            <SearchSelect
              ariaLabel="Employee"
              placeholder="All employees"
              emptyText="No employee found"
              value={employeeId}
              options={staff.map((e) => ({ id: e.id, label: e.full_name, searchText: e.full_name }))}
              onChange={setEmployeeId}
            />
          </div>
          <div className="gv-field">
            <label>Record type</label>
            <SearchSelect
              ariaLabel="Record type"
              placeholder="All types"
              emptyText="No record type found"
              value={entityTable}
              options={ENTITY_TABLES.map((t) => ({ id: t, label: t, searchText: t.replace(/_/g, ' ') }))}
              onChange={setEntityTable}
            />
          </div>
          <div className="gv-field">
            <label>Action</label>
            <SearchSelect
              ariaLabel="Action"
              placeholder="All actions"
              emptyText="No action found"
              value={action}
              options={ACTIONS.map((a) => ({ id: a, label: a, searchText: a.replace(/_/g, ' ') }))}
              onChange={setAction}
            />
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

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
      <div className="gv-pager" style={{ flex: '1 1 16rem', minWidth: 0 }}>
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
      <ListExportButtons
        title="Audit Log"
        rows={rows ?? []}
        criteria={exportCriteria}
        fetchRows={fetchAllRows}
        columns={[
          { header: 'When', value: (r) => r.created_at, kind: 'date', width: 14 },
          { header: 'Who', value: (r) => r.employee_name, width: 18 },
          { header: 'Branch', value: (r) => r.branch_name, width: 18 },
          { header: 'Record', value: (r) => r.document_no ?? r.entity_table, width: 22 },
          { header: 'Action', value: (r) => r.action, width: 14 },
          { header: 'Field', value: (r) => r.field_name, width: 16 },
          { header: 'Change', value: (r) => (r.field_name ? `${r.old_value ?? '\u2014'} \u2192 ${r.new_value ?? '\u2014'}` : r.new_value), width: 34 },
          { header: 'Reason', value: (r) => r.reason, width: 24 },
        ]}
      />
      </div>

      {busy && <WaitState size="md" />}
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
