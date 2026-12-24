'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ContactInput } from '@/components/contact-input';
import { contactFieldErrors } from '@/lib/contact';
import { api } from '@/lib/api';
import { formEnterChain } from '@/components/use-page-shortcuts';
import { ShortcutGuide } from '../page-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PermissionMatrix, canonicalMatrixKey, serverMatrixAllowedCount, type MatrixModule, type ServerPermissionStatus } from '@/components/permission-matrix';
import {
  ActionButton, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
  StatusSwitch, ToneBadge,
} from '@/components/record-actions';
import { SearchSelect } from '@/components/search-select';
import { VaultWheel } from '@/components/vault-wheel';
import { ListExportButtons } from '@/components/list-export-buttons';

interface StaffBranch { id: string; name: string; is_primary?: boolean }
interface StaffRole { id: string; name: string }
interface Staff {
  id: string;
  full_name: string;
  login_email: string | null;
  home_branch_id: string | null;
  is_active: boolean;
  roles: StaffRole[];
  branches: StaffBranch[];
  totp_enrolled?: boolean;
  last_login_at?: string | null;
  delete_reason?: string | null;
}
interface Role { id: string; name: string; rights?: string[] }
type ModuleRow = MatrixModule;
interface Branch { id: string; name: string; code: string }
interface Override { right_key: string; effect: string }
interface CounterOption { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null }
interface CounterAssignment {
  employee_id: string; employee_name: string; counter_id: string;
  counter_name: string; branch_id: string; has_open_session?: boolean; open_session_id?: string | null;
}
interface StaffPermissions {
  employee?: { id: string; full_name: string };
  roles?: { id: string; name: string }[];
  overrides: Override[];
  effective_rights: string[];
  revoked_rights: string[];
  permissions: ServerPermissionStatus[];
  counts?: { allowed?: number; granted_individually?: number; revoked_individually?: number; pages_with_access?: number };
}

const inputStyle: React.CSSProperties = { padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' };

// Staff Accounts (Company Admin): create with roles + exactly one branch
// (single-branch employee, owner ruling 16 Dec 2026; Owner exempt),
// edit, activate/deactivate, reset password, per-user rights overrides
// (grant/revoke on top of role rights), delete with reason, restore.
export default function CompanyStaffPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [modules, setModules] = useState<ModuleRow[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ name: '', loginEmail: '', password: '', homeBranchId: '' });
  const [createRoles, setCreateRoles] = useState<string[]>([]);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [editRoles, setEditRoles] = useState<string[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [newOverride, setNewOverride] = useState({ right_key: '', effect: 'grant' });
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetTotpId, setResetTotpId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Staff | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<Staff | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [detailsOverrides, setDetailsOverrides] = useState<Override[] | null>(null);
  const [permData, setPermData] = useState<StaffPermissions | null>(null);
  const [permLoading, setPermLoading] = useState(false);
  const [permError, setPermError] = useState('');
  const [baselineOverrides, setBaselineOverrides] = useState<Override[]>([]);
  const [detailsPerm, setDetailsPerm] = useState<StaffPermissions | null>(null);
  const [detailsPermError, setDetailsPermError] = useState(false);
  const [discardConfirm, setDiscardConfirm] = useState<null | (() => void)>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [createHomeBranchInvalid, setCreateHomeBranchInvalid] = useState(false);
  // Single counter assignment (Lane D): branch counters + current
  // assignments from /counters/assignment-options (Company Admin
  // staff-management read). One counter per employee; changing it
  // is a reassignment the API refuses while a session is open.
  const [counterOptions, setCounterOptions] = useState<CounterOption[]>([]);
  const [counterAssignments, setCounterAssignments] = useState<CounterAssignment[]>([]);
  const [createCounterId, setCreateCounterId] = useState('');
  const [editCounterId, setEditCounterId] = useState('');
  const [createCounterInvalid, setCreateCounterInvalid] = useState(false);
  const [editCounterInvalid, setEditCounterInvalid] = useState(false);
  const [editHomeBranchInvalid, setEditHomeBranchInvalid] = useState(false);
  const createNameRef = useRef<HTMLInputElement | null>(null);
  const editNameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (del = false) => {
    try {
      const [staff, r, b, m] = await Promise.all([
        api<Staff[]>(`/company/staff${del ? '?deleted=1' : ''}`),
        api<Role[]>('/company/roles'),
        api<Branch[]>('/company/branches'),
        api<ModuleRow[]>('/modules').catch(() => [] as ModuleRow[]),
      ]);
      setRows(staff); setRoles(r); setBranches(b);
      try {
        const opts = await api<{ counters: CounterOption[]; assignments: CounterAssignment[] }>('/counters/assignment-options');
        setCounterOptions(opts.counters ?? []);
        setCounterAssignments(opts.assignments ?? []);
      } catch { setCounterOptions([]); setCounterAssignments([]); }
      setModules(m);
      // Drop stale branch selections that are not in this company's
      // branch list (e.g. picked before the list was company-scoped).
      const own = new Set(b.map((x) => x.id));
      setForm((prev) => (prev.homeBranchId && !own.has(prev.homeBranchId) ? { ...prev, homeBranchId: '' } : prev));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);

  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? '—';
  // The employee's single branch: home branch, else the primary/first
  // assigned branch (a Manager may have an assignment with no home).
  const singleBranchId = (s: Staff) =>
    (s.home_branch_id && branches.some((b) => b.id === s.home_branch_id) ? s.home_branch_id : null)
    ?? s.branches.find((b) => b.is_primary && branches.some((x) => x.id === b.id))?.id
    ?? s.branches.find((b) => branches.some((x) => x.id === b.id))?.id
    ?? null;
  const singleBranchName = (s: Staff) => branchName(singleBranchId(s));
  const isOwnerRoleSelected = (roleIds: string[]) =>
    roles.some((r) => r.name === 'Owner' && roleIds.includes(r.id));

  const assignmentOf = (employeeId: string) => counterAssignments.find((a) => a.employee_id === employeeId) ?? null;
  const countersForBranch = (branchId: string | null | undefined) =>
    branchId ? counterOptions.filter((c) => c.branch_id === branchId) : [];
  // Reassignment warning (mistake-preventing only): shown when the
  // picked counter differs from the current one and a session is
  // open on the current counter — the API refuses until it closes.
  const reassignmentWarning = (employeeId: string | null, pickedCounterId: string): string => {
    if (!employeeId || !pickedCounterId) return '';
    const current = assignmentOf(employeeId);
    if (!current || current.counter_id === pickedCounterId) return '';
    const picked = counterOptions.find((c) => c.id === pickedCounterId);
    return current.has_open_session
      ? `${current.counter_name} has an open session — close it before reassigning to ${picked?.name ?? 'another counter'}.`
      : `Reassigns from ${current.counter_name} to ${picked?.name ?? 'another counter'} — effective from the next session.`;
  };

  const pager = useRecordPager(rows ?? [], (s) => [
    s.full_name, s.login_email ?? '', s.roles.map((r) => r.name).join(' '),
    s.branches.map((b) => b.name).join(' '), singleBranchName(s), assignmentOf(s.id)?.counter_name ?? '',
    showDeleted ? 'Deleted' : s.is_active ? 'Active staff-active' : 'Inactive staff-inactive',
    s.totp_enrolled ? 'totp-enrolled' : 'totp-not-enrolled', s.delete_reason ?? '',
  ].join(' '));
  const toggleIn = (list: string[], id: string, apply: (v: string[]) => void) =>
    apply(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
    if (createHomeBranchInvalid) { setError('Select a branch from the list.'); return; }
    if (createCounterInvalid) { setError('Select a counter from the list.'); return; }
    if (!form.homeBranchId && !isOwnerRoleSelected(createRoles)) { setError('Branch is required — each employee belongs to a single branch.'); return; }
    if (!form.name.trim()) { setError('Full name is required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.loginEmail.trim())) { setError('Login email must be a valid email address.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const created = await api<{ id?: string }>('/company/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name, loginEmail: form.loginEmail, password: form.password,
          roleIds: createRoles,
          // Single branch: branchId is the contract; branchIds (array of
          // one) + homeBranchId kept for the existing API until the
          // single-branch API deploy lands together with this web build.
          branchId: form.homeBranchId || undefined,
          branchIds: form.homeBranchId ? [form.homeBranchId] : [],
          homeBranchId: form.homeBranchId || undefined,
        }),
      });
      let assigned = false;
      if (createCounterId && created?.id) {
        try {
          await api(`/counters/${createCounterId}/assign`, {
            method: 'POST', body: JSON.stringify({ employeeId: created.id }),
          });
          assigned = true;
        } catch (err: any) {
          // Account exists; only the counter assignment failed —
          // say so plainly instead of implying nothing was created.
          setError(`Staff account created, but the counter was not assigned: ${err.message ?? err} Assign it from Edit.`);
        }
      }
      setForm({ name: '', loginEmail: '', password: '', homeBranchId: '' });
      setCreateRoles([]);
      setCreateCounterId('');
      if (!createCounterId || assigned) {
        setNotice(assigned
          ? `Staff account created — assigned to ${counterOptions.find((c) => c.id === createCounterId)?.name ?? 'counter'}.`
          : 'Staff account created.');
      }
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function loadPermissions(id: string): Promise<StaffPermissions> {
    setPermLoading(true); setPermError('');
    try {
      const data = await api<StaffPermissions>(`/company/staff/${id}/permissions`);
      setPermData(data);
      setOverrides(data.overrides ?? []);
      setBaselineOverrides(data.overrides ?? []);
      return data;
    } catch (err: any) {
      setPermError(err.message ?? 'Permissions could not be loaded.');
      throw err;
    } finally { setPermLoading(false); }
  }

  async function startEdit(s: Staff) {
    setDetailsId(null);
    setEditing({ ...s, home_branch_id: singleBranchId(s) });
    setEditCounterId(assignmentOf(s.id)?.counter_id ?? '');
    setEditRoles(s.roles.map((r) => r.id));
    setError(''); setNotice('');
    setTab('create');
    setPermData(null); setOverrides([]); setBaselineOverrides([]);
    try { await loadPermissions(s.id); } catch { /* error shown with retry in permissions section */ }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    if (editHomeBranchInvalid) { setError('Select a branch from the list.'); return; }
    if (editCounterInvalid) { setError('Select a counter from the list.'); return; }
    if (!editing.home_branch_id && !isOwnerRoleSelected(editRoles)) { setError('Branch is required — each employee belongs to a single branch.'); return; }
    if (!editing.full_name.trim()) { setError('Full name is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editing.full_name, homeBranchId: editing.home_branch_id ?? undefined, isActive: editing.is_active }),
      });
      await api(`/company/staff/${editing.id}/roles`, { method: 'PUT', body: JSON.stringify({ roleIds: editRoles }) });
      await api(`/company/staff/${editing.id}/branches`, {
        method: 'PUT',
        body: JSON.stringify({
          branchId: editing.home_branch_id ?? undefined,
          branchIds: editing.home_branch_id ? [editing.home_branch_id] : [],
          primaryBranchId: editing.home_branch_id ?? undefined,
        }),
      });
      const currentAssignment = assignmentOf(editing.id);
      if (editCounterId && editCounterId !== currentAssignment?.counter_id) {
        await api(`/counters/${editCounterId}/assign`, {
          method: 'POST', body: JSON.stringify({ employeeId: editing.id }),
        });
      }
      setNotice(editCounterId && editCounterId !== currentAssignment?.counter_id
        ? `Staff account updated — assigned to ${counterOptions.find((c) => c.id === editCounterId)?.name ?? 'counter'}.`
        : 'Staff account updated.');
      setEditing(null);
      setTab('existing');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function saveOverrides() {
    if (!editing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${editing.id}/rights`, { method: 'PUT', body: JSON.stringify({ rights: overrides }) });
      const data = await loadPermissions(editing.id);
      const granted = data.counts?.granted_individually ?? (data.overrides ?? []).filter((o) => o.effect === 'grant').length;
      const revoked = data.counts?.revoked_individually ?? (data.revoked_rights ?? []).length;
      // Same grid definition as the matrix summary (24 Dec 2026):
      // the API count includes legacy/non-grid rights and reads
      // differently from the grid the owner is looking at.
      const allowed = modules.length ? serverMatrixAllowedCount(modules, data.permissions ?? [])
        : data.counts?.allowed ?? (data.effective_rights ?? []).length;
      setNotice(`Permissions saved — Allowed: ${allowed} · Granted individually: ${granted} · Revoked individually: ${revoked}.`);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doReset(id: string) {
    if (resetPassword.length < 8) { setError('The new password must be at least 8 characters.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword: resetPassword }) });
      setResetId(null); setResetPassword(''); setDetailsId(null); setNotice('Password reset.');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doResetTotp(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await api<{ sessionsRevoked: number }>(`/company/staff/${id}/reset-totp`, { method: 'POST', body: '{}' });
      setResetTotpId(null); setDetailsId(null);
      setNotice(`Authenticator reset — the employee enrols a new one at their next sign-in. ${res.sessionsRevoked} session(s) revoked.`);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/company/staff/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null); setNotice('Staff account deleted.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      setNotice('Staff account restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function toggleActive(s: Staff) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${s.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !s.is_active }) });
      setNotice(`${s.full_name} is now ${!s.is_active ? 'active' : 'inactive'}.`);
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function openDetails(s: Staff) {
    setDetailsId(s.id);
    setDetailsOverrides(null);
    setDetailsPerm(null); setDetailsPermError(false);
    try {
      const data = await api<StaffPermissions>(`/company/staff/${s.id}/permissions`);
      setDetailsPerm(data);
      setDetailsOverrides(data.overrides ?? []);
    } catch { setDetailsOverrides([]); setDetailsPermError(true); }
  }


  // Individual permissions (plan §2): role rights from the roles
  // currently ticked above; the matrix shows From role / Granted /
  // Revoked per action with the effective result and its source.
  const roleRightsMap = new Map<string, string[]>();
  for (const r of roles) {
    if (!editRoles.includes(r.id)) continue;
    for (const key of r.rights ?? []) roleRightsMap.set(key, [...(roleRightsMap.get(key) ?? []), r.name]);
  }
  const setOverride = (key: string, state: 'role' | 'grant' | 'revoke') =>
    setOverrides((prev) => {
      const rest = prev.filter((o) => o.right_key !== key);
      return state === 'role' ? rest : [...rest, { right_key: key, effect: state }];
    });
  // Dashboard is a matrix page in every package (15 Dec 2026), so its
  // override never also lists under "Other individual permissions".
  const moduleKeys = new Set([...modules.filter((m) => m.granted_to_company).map((m) => m.module_key), 'dashboard']);
  const RIGHT_MODULE: Record<string, string> = {
    parties: 'party_accounts', sales: 'ready_made_sales', stock_items: 'ready_made_sales',
    crm: 'crm_reminders', attachments: 'photos_attachments',
  };
  const otherOverrides = overrides.filter((o) => {
    const prefix = canonicalMatrixKey(o.right_key).split('.')[0];
    return !moduleKeys.has(RIGHT_MODULE[prefix] ?? prefix)
      && !['counters', 'opening_balances', 'opening_stock', 'company_admin', 'audit', 'gold_rate', 'visits'].includes(prefix);
  });
  const permChanged = JSON.stringify([...overrides].sort((a, b) => a.right_key.localeCompare(b.right_key)))
    !== JSON.stringify([...baselineOverrides].sort((a, b) => a.right_key.localeCompare(b.right_key)));
  const guardUnsaved = (leave: () => void) => {
    if (editing && permChanged) setDiscardConfirm(() => leave);
    else leave();
  };
  const rolesUnchanged = !!editing
    && JSON.stringify([...editRoles].sort()) === JSON.stringify(editing.roles.map((r) => r.id).sort());

  const checkRow = (checked: boolean, onChange: () => void, label: string) => (
    <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={onChange} /> {label}
    </label>
  );

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function staffActions(s: Staff) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="edit" onClick={() => void startEdit(s)}>
              Edit
            </ActionButton>
            <ActionButton action="permissions" onClick={() => void startEdit(s).then(() => document.getElementById('gv-permissions')?.scrollIntoView({ behavior: 'smooth' }))}>
              Permissions
            </ActionButton>
            <ActionButton action="resetPassword" onClick={() => { setResetId(s.id); setResetPassword(''); }}>
              Reset password
            </ActionButton>
            <ActionButton action="resetAuthenticator" onClick={() => setResetTotpId(s.id)}>
              Reset authenticator
            </ActionButton>
            <ActionButton action="delete" onClick={() => { setDeletingId(s.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setConfirmRestore(s)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsStaff = detailsId ? (rows ?? []).find((s) => s.id === detailsId) ?? null : null;
  const exportCriteria = [
    showDeleted ? 'Deleted employees' : '',
    pager.query.trim() === 'staff-active' ? 'Status: Active'
      : pager.query.trim() === 'staff-inactive' ? 'Status: Inactive'
      : pager.query.trim() === 'totp-enrolled' ? 'Authenticator enrolled'
      : pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  return (
    <div>
      <ShortcutGuide
        tab={tab}
        setTab={setTab}
        saveEnabled={!busy && !resetId && !deletingId}
        onSave={() => { if (editing && permChanged) void saveOverrides(); else void (editing ? saveEdit : create)({ preventDefault: () => {} } as React.FormEvent); }}
        onEscClear={resetId
          ? () => { setResetId(null); setResetPassword(''); }
          : deletingId
            ? () => { setDeletingId(null); setDeleteReason(''); }
            : editing
              ? () => guardUnsaved(() => { setEditing(null); setTab('existing'); })
              : undefined}
      />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editing ? 'Edit Employee' : 'Create New Employee'}
        existingLabel={`Existing Employees${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={(t) => { if (t === 'existing') guardUnsaved(() => setTab(t)); else setTab(t); }}
      />

      {tab === 'create' && (editing ? (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>Edit — {editing.full_name}</h3>
          <form noValidate onSubmit={saveEdit} onKeyDown={formEnterChain} data-enter-chain>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field"><label>Full name</label><input ref={editNameRef} required value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} /></div>
              <div className="gv-field">
                <label>Branch</label>
                <SearchSelect
                  ariaLabel="Branch"
                  placeholder="Select branch…"
                  emptyText="No branch found"
                  value={editing.home_branch_id ?? ''}
                  options={branches.map((b) => ({ id: b.id, label: `${b.code} - ${b.name}`, searchText: `${b.code} ${b.name}` }))}
                  onChange={(id) => { setEditing({ ...editing, home_branch_id: id || null }); if (!countersForBranch(id).some((c) => c.id === editCounterId)) setEditCounterId(''); }}
                  onInvalidChange={setEditHomeBranchInvalid}
                />
              </div>
              <div className="gv-field">
                <label>Counter</label>
                <SearchSelect
                  ariaLabel="Counter"
                  placeholder={editing.home_branch_id ? 'Select counter…' : 'Select branch first'}
                  emptyText="No counter in this branch"
                  value={editCounterId}
                  options={countersForBranch(editing.home_branch_id).map((c) => ({ id: c.id, label: c.name, searchText: c.name }))}
                  onChange={(id) => setEditCounterId(id)}
                  onInvalidChange={setEditCounterInvalid}
                />
                {reassignmentWarning(editing.id, editCounterId) && (
                  <span className="gv-error" style={{ fontSize: '0.9rem' }}>{reassignmentWarning(editing.id, editCounterId)}</span>
                )}
              </div>
            </div>
            <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginBottom: '0.75rem' }}>
              <input type="checkbox" checked={editing.is_active} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} /> Account active
            </label>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Roles</strong></p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {roles.map((r) => <span key={r.id}>{checkRow(editRoles.includes(r.id), () => toggleIn(editRoles, r.id, setEditRoles), r.name)}</span>)}
              {roles.length === 0 && <span className="gv-muted">No roles yet — create them on the Roles &amp; Permissions page.</span>}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save changes'}</button>
              <button type="button" className="gv-btn-secondary" onClick={() => guardUnsaved(() => { setEditing(null); setTab('existing'); })}>Cancel</button>
            </div>
          </form>

          <h4 id="gv-permissions" style={{ marginBottom: '0.4rem' }}>Permissions — {editing.full_name}</h4>
          {permLoading && <p className="gv-muted" aria-busy="true"><VaultWheel size="sm" /> Loading permissions…</p>}
          {!permLoading && permError && (
            <p className="gv-error">{permError}{' '}
              <button type="button" className="gv-btn-secondary" style={{ width: 'auto' }} onClick={() => void loadPermissions(editing.id).catch(() => {})}>Retry</button>
            </p>
          )}
          {!permLoading && !permError && permData && (
            <PermissionMatrix
              mode="individual"
              modules={modules}
              roleRights={roleRightsMap}
              overrides={overrides}
              onChange={setOverrides}
              serverPermissions={rolesUnchanged ? permData.permissions : undefined}
              baselineOverrides={baselineOverrides}
              employeeName={editing.full_name}
              roleNames={roles.filter((r) => editRoles.includes(r.id)).map((r) => r.name)}
            />
          )}
          {otherOverrides.length > 0 && (
            <div style={{ marginTop: '0.75rem' }}>
              <p style={{ margin: '0 0 0.4rem' }}><strong>Other individual permissions</strong></p>
              {otherOverrides.map((o) => (
                <div key={o.right_key} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.4rem' }}>
                  <span>{o.right_key}</span>
                  <ToneBadge tone={o.effect === 'grant' ? 'ok' : 'muted'}>{o.effect === 'grant' ? 'Granted' : 'Revoked'}</ToneBadge>
                  <button className="gv-btn-secondary" onClick={() => setOverride(o.right_key, 'role')}>From role</button>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
            <input value={newOverride.right_key} onChange={(e) => setNewOverride({ ...newOverride, right_key: e.target.value })} style={{ ...inputStyle, flex: '1 1 14rem' }} placeholder="Specific permission, e.g. workshop.charge_loss" />
            <select value={newOverride.effect} onChange={(e) => setNewOverride({ ...newOverride, effect: e.target.value })} style={inputStyle}>
              <option value="grant">Granted</option>
              <option value="revoke">Revoked</option>
            </select>
            <button className="gv-btn-secondary" onClick={() => { if (newOverride.right_key.trim()) { setOverride(newOverride.right_key.trim(), newOverride.effect as 'grant' | 'revoke'); setNewOverride({ right_key: '', effect: 'grant' }); } }}>Add right</button>
            <button className="gv-btn" disabled={busy} onClick={saveOverrides} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save permissions'}</button>
          </div>
        </div>
      ) : (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={create} onKeyDown={formEnterChain} data-enter-chain noValidate>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field"><label>Full name</label><input ref={createNameRef} required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
              <div className="gv-field"><label>Login email</label><ContactInput kind="email" label="Login email" required value={form.loginEmail} onChange={(e) => setForm((f) => ({ ...f, loginEmail: e.target.value }))} /></div>
              <div className="gv-field"><label>Password (min 8 characters)</label><input required type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} /></div>
              <div className="gv-field">
                <label>Branch</label>
                <SearchSelect
                  ariaLabel="Branch"
                  placeholder="Select branch…"
                  emptyText="No branch found"
                  value={form.homeBranchId}
                  options={branches.map((b) => ({ id: b.id, label: `${b.code} - ${b.name}`, searchText: `${b.code} ${b.name}` }))}
                  onChange={(id) => { setForm((f) => ({ ...f, homeBranchId: id })); if (!countersForBranch(id).some((c) => c.id === createCounterId)) setCreateCounterId(''); }}
                  onInvalidChange={setCreateHomeBranchInvalid}
                />
              </div>
              <div className="gv-field">
                <label>Counter</label>
                <SearchSelect
                  ariaLabel="Counter"
                  placeholder={form.homeBranchId ? 'Select counter…' : 'Select branch first'}
                  emptyText="No counter in this branch"
                  value={createCounterId}
                  options={countersForBranch(form.homeBranchId).map((c) => ({ id: c.id, label: c.name, searchText: c.name }))}
                  onChange={(id) => setCreateCounterId(id)}
                  onInvalidChange={setCreateCounterInvalid}
                />
              </div>
            </div>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Roles</strong></p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {roles.map((r) => <span key={r.id}>{checkRow(createRoles.includes(r.id), () => toggleIn(createRoles, r.id, setCreateRoles), r.name)}</span>)}
              {roles.length === 0 && <span className="gv-muted">No roles yet — create them on the Roles &amp; Permissions page.</span>}
            </div>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Creating…</> : 'Add staff account'}</button>
          </form>
        </div>
      ))}

      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted employees' : 'Existing employees'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="employees"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setDeletingId(null);
            setDeleteReason('');
            setResetId(null);
            setResetTotpId(null);
            setDetailsId(null);
          }}
        />
      </div>
      {(!error || rows) && (
        <SummaryStrip
          loading={!rows}
          items={showDeleted ? [
            { label: 'Deleted employees', value: rows?.length ?? 0, tone: 'delete', onClick: () => pager.setQuery(''), active: pager.query === '' },
            { label: 'Roles', value: roles.length, tone: 'permissions' },
          ] : [
            { label: 'Total staff', value: rows?.length ?? 0, onClick: () => pager.setQuery(''), active: pager.query === '' },
            { label: 'Active', value: (rows ?? []).filter((s) => s.is_active).length, tone: 'activate', onClick: () => pager.setQuery('staff-active'), active: pager.query === 'staff-active' },
            { label: 'Inactive', value: (rows ?? []).filter((s) => !s.is_active).length, tone: 'deactivate', onClick: () => pager.setQuery('staff-inactive'), active: pager.query === 'staff-inactive' },
            { label: 'Authenticator enrolled', value: (rows ?? []).filter((s) => s.totp_enrolled).length, tone: 'verify', onClick: () => pager.setQuery('totp-enrolled'), active: pager.query === 'totp-enrolled' },
            { label: 'Roles', value: roles.length, tone: 'permissions' },
          ]}
        />
      )}
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted employees.' : 'No staff accounts found.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="staff accounts" />
          </div>
          <ListExportButtons
            title={showDeleted ? 'Deleted Employees' : 'Existing Employees'}
            rows={pager.filteredRows}
            criteria={exportCriteria}
            columns={[
              { header: 'Employee', value: (s) => `${s.full_name}${s.login_email ? ` (${s.login_email})` : ''}`, width: 36 },
              { header: 'Status', value: (s) => (showDeleted ? 'Deleted' : s.is_active ? 'Active' : 'Inactive'), width: 12 },
              { header: 'Branch', value: (s) => singleBranchName(s), width: 22 },
              { header: 'Counter', value: (s) => assignmentOf(s.id)?.counter_name ?? null, width: 20 },
              { header: 'Role', value: (s) => s.roles.map((r) => r.name).join(', ') || null, width: 26 },
              { header: 'Authenticator', value: (s) => (s.totp_enrolled ? 'Enrolled' : 'Not enrolled'), width: 16 },
            ]}
          />
        </div>
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Employee</th><th>Status</th><th>Branch</th><th>Counter</th><th>Role</th><th>Authenticator</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((s) => (
              <Fragment key={s.id}>
              <tr>
                <td>
                  <strong>{s.full_name}</strong>
                  <div className="gv-muted">{s.login_email ?? '—'}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? <DeletedBadge /> : (
                    <StatusSwitch
                      checked={s.is_active}
                      ariaLabel={`${s.full_name} active`}
                      disabled={busy}
                      onToggle={() => setConfirmToggle(s)}
                    />
                  )}
                </td>
                <td>{singleBranchName(s)}</td>
                <td>{assignmentOf(s.id)?.counter_name ?? '—'}{assignmentOf(s.id)?.has_open_session ? <div className="gv-muted" style={{ fontSize: '0.82rem' }}>Session open</div> : null}</td>
                <td>{s.roles.map((r) => r.name).join(', ') || '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {s.totp_enrolled ? <ToneBadge tone="ok">Enrolled</ToneBadge> : <ToneBadge tone="muted">Not enrolled</ToneBadge>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {deletingId === s.id ? (
                    <InlineDeleteConfirm
                      impact={`Deleting ${s.full_name} removes the account from the staff list and blocks sign-in. Roles and branch assignments stay on record and return if the account is restored.`}
                      reason={deleteReason}
                      onReasonChange={setDeleteReason}
                      onConfirm={() => void doDelete(s.id)}
                      onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                      busy={busy}
                      reasonLabel={`Reason for deleting ${s.full_name}`}
                    />
                  ) : (
                    <>
                      <ActionButton action="details" onClick={() => void openDetails(s)}>
                        Details
                      </ActionButton>
                      {staffActions(s)}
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

      {detailsStaff && (
        <DetailsDialog
          title={detailsStaff.full_name}
          badge={showDeleted
            ? <DeletedBadge />
            : <ToneBadge tone={detailsStaff.is_active ? 'ok' : 'muted'}>{detailsStaff.is_active ? 'Active' : 'Inactive'}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={staffActions(detailsStaff)}
        >
                <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                  <span><span className="gv-muted">Employee: </span>{detailsStaff.full_name}</span>
                  <span><span className="gv-muted">Login email: </span>{detailsStaff.login_email ?? '—'}</span>
                  <span><span className="gv-muted">Status: </span>{showDeleted ? 'Deleted' : detailsStaff.is_active ? 'Active' : 'Inactive'}</span>
                  <span><span className="gv-muted">Branch: </span>{singleBranchName(detailsStaff)}</span>
                  <span><span className="gv-muted">Counter: </span>{assignmentOf(detailsStaff.id)?.counter_name ?? 'Not assigned'}{assignmentOf(detailsStaff.id)?.has_open_session ? ' (session open)' : ''}</span>
                  <span><span className="gv-muted">Roles: </span>{detailsStaff.roles.map((r) => r.name).join(', ') || '—'}</span>
                  <span><span className="gv-muted">Authenticator: </span>{detailsStaff.totp_enrolled ? 'Enrolled' : 'Not enrolled'}</span>
                  <span><span className="gv-muted">Last sign-in: </span>{detailsStaff.last_login_at ? new Date(detailsStaff.last_login_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'}</span>
                  <span>
                    <span className="gv-muted">Permissions allowed: </span>
                    {detailsPerm === null && !detailsPermError ? <><VaultWheel size="sm" /> Loading…</> : detailsPermError ? 'Could not load' : (modules.length && detailsPerm?.permissions ? serverMatrixAllowedCount(modules, detailsPerm.permissions) : detailsPerm?.counts?.allowed ?? detailsPerm?.effective_rights?.length ?? 0)}
                  </span>
                  <span>
                    <span className="gv-muted">Granted individually: </span>
                    {detailsPerm === null && !detailsPermError ? <><VaultWheel size="sm" /> Loading…</> : detailsPermError ? '—' : (detailsPerm?.counts?.granted_individually ?? (detailsOverrides ?? []).filter((o) => o.effect === 'grant').length)}
                  </span>
                  <span>
                    <span className="gv-muted">Revoked individually: </span>
                    {detailsPerm === null && !detailsPermError ? <><VaultWheel size="sm" /> Loading…</> : detailsPermError ? '—' : (detailsPerm?.counts?.revoked_individually ?? detailsPerm?.revoked_rights?.length ?? 0)}
                  </span>
                  <span>
                    <span className="gv-muted">Revoked permissions: </span>
                    {detailsPerm === null && !detailsPermError ? <><VaultWheel size="sm" /> Loading…</> : detailsPermError ? '—' : (detailsPerm?.revoked_rights?.length ? detailsPerm.revoked_rights.join(', ') : 'None')}
                  </span>
                  {showDeleted && detailsStaff.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsStaff.delete_reason}</span>}
                </div>
        </DetailsDialog>
      )}
      {discardConfirm && (
        <ConfirmAction
          title="Unsaved permission changes"
          impact="Permission changes have not been saved. Leave without saving?"
          confirmLabel="Leave without saving"
          busyLabel="Working…"
          busy={false}
          onConfirm={async () => { const leave = discardConfirm; setDiscardConfirm(null); leave(); }}
          onCancel={() => setDiscardConfirm(null)}
        />
      )}
      {confirmToggle && (
        <ConfirmAction
          title={confirmToggle.is_active ? 'Deactivate employee' : 'Activate employee'}
          impact={`${confirmToggle.full_name} will be set to ${confirmToggle.is_active ? 'Inactive' : 'Active'}.`}
          confirmLabel={confirmToggle.is_active ? 'Deactivate' : 'Activate'}
          busyLabel="Working…"
          busy={busy}
          onConfirm={async () => { await toggleActive(confirmToggle); setConfirmToggle(null); }}
          onCancel={() => setConfirmToggle(null)}
        />
      )}
      {confirmRestore && (
        <ConfirmAction
          title="Restore employee"
          impact={`${confirmRestore.full_name} returns to the staff list.`}
          confirmLabel="Restore"
          busyLabel="Working…"
          busy={busy}
          onConfirm={async () => { await restore(confirmRestore.id); setConfirmRestore(null); }}
          onCancel={() => setConfirmRestore(null)}
        />
      )}
      {resetTotpId !== null && (() => {
        const s = rows?.find((x) => x.id === resetTotpId);
        if (!s) return null;
        return (
          <ConfirmAction
            title="Reset authenticator"
            impact={`Reset the authenticator for ${s.full_name}? Live sessions are revoked and a new authenticator is enrolled at the next sign-in.`}
            confirmLabel="Confirm reset"
            busyLabel="Resetting…"
            busy={busy}
            onConfirm={async () => { await doResetTotp(s.id); setResetTotpId(null); }}
            onCancel={() => setResetTotpId(null)}
          />
        );
      })()}
      {resetId !== null && (() => {
        const s = rows?.find((x) => x.id === resetId);
        if (!s) return null;
        return (
          <ConfirmDialog title="Reset password" onCancel={() => { setResetId(null); setResetPassword(''); }}>
            <p style={{ margin: '0 0 0.7rem' }}>New password for {s.full_name}.</p>
            <input autoFocus type="password" aria-label={`New password for ${s.full_name}`} placeholder="New password (min 8)" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} style={{ ...inputStyle, width: '100%', marginBottom: '0.9rem' }} />
            {error && <p className="gv-error" style={{ margin: '0 0 0.7rem' }}>{error}</p>}
            <div className="gv-dialog-actions">
              <ActionButton action="cancel" onClick={() => { setResetId(null); setResetPassword(''); }}>
                
                Cancel
              </ActionButton>
              <ActionButton action="confirm" disabled={busy} onClick={() => void doReset(s.id)}>
                
                {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save password'}
              </ActionButton>
            </div>
          </ConfirmDialog>
        );
      })()}
    </div>
  );
}
