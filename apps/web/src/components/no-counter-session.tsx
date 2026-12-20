'use client';
import { useState } from 'react';
import { LockedInput } from '@/components/locked-input';
import { api } from '@/lib/api';
import { useMyRevokedRights, useMyRights, useMyRoles } from './permission-matrix';
import { ConfirmDialog } from './record-actions';
import { NumericInput } from './numeric-input';
import { SearchSelect } from './search-select';
import { VaultWheel } from './vault-wheel';

export interface CounterPickerRow {
  id?: string;
  name?: string;
  branch_id: string;
  open_session_id: string | null;
  i_may_open?: boolean;
}

/**
 * May this employee use the Open Counter action? (owner, 16 Dec 2026)
 * - A closed counter they may open (server i_may_open: assigned, or
 *   counters.manage / '*' employee) in the form's branch, OR
 * - counters.manage itself: with NO counter in the branch at all
 *   (none created yet, or all deleted) there is no closed row to key
 *   off, but manage can create a counter and open it — the action must
 *   still show, or the branch can never get its first session from a
 *   transaction form. The picker list is scoped to the employee's own
 *   branch, so a non-empty list with no row in the form's branch means
 *   the form belongs to another branch (return forms) — creating a
 *   counter at home would not help there, so no action then.
 * Hidden only when truly no access: no counters right, counters.view
 * revoked (Counters page unreachable), counters.manage revoked with
 * no assigned counter, or an Owner (Company Admin) account, which
 * never operates. The API still enforces every step.
 */
export function openCounterLinkVisible(
  counters: CounterPickerRow[],
  branchId: string | null | undefined,
  rights: string[] | null,
  revoked: string[],
  roles: string[] | null,
): boolean {
  if (!rights) return false;
  if (roles?.includes('Owner') && !roles.includes('SaaS Admin')) return false;
  if (revoked.includes('counters.view')) return false;
  const countersRight = rights.includes('*')
    || rights.some((r) => r.startsWith('counters.') && !revoked.includes(r));
  if (!countersRight) return false;
  const assignedClosed = counters.some((c) =>
    !c.open_session_id && c.i_may_open && (!branchId || c.branch_id === branchId));
  if (assignedClosed) return true;
  const canManage = rights.includes('counters.manage') && !revoked.includes('counters.manage');
  if (!canManage) return false;
  const branchMismatch = !!branchId && counters.length > 0
    && !counters.some((c) => c.branch_id === branchId);
  return !branchMismatch;
}

/**
 * "No counter session is open…" message with an Open Counter action
 * beside it (owner, 16 Dec 2026) — shown only when this employee may
 * actually open (or create and open) a counter; see
 * openCounterLinkVisible. Owner, 17 Dec 2026: the action opens a
 * pop-up form HERE on the transaction page instead of navigating to
 * the Counters page, so everything already typed in the form is
 * preserved. On success the pop-up closes and onOpened(sessionId)
 * lets the form refresh its counter list and select the new session.
 */
export function NoCounterSessionText({ counters, branchId, message, onOpened }: {
  counters: CounterPickerRow[];
  branchId?: string | null;
  message?: string;
  onOpened?: (sessionId: string) => void | Promise<void>;
}) {
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const roles = useMyRoles();
  const canOpen = openCounterLinkVisible(counters, branchId, rights, revoked, roles);
  const [showPopup, setShowPopup] = useState(false);
  return (
    <>
      {message ?? 'No counter session is open for your branch.'}
      {canOpen && (
        <button
          type="button"
          onClick={() => setShowPopup(true)}
          style={{
            marginLeft: '0.5rem', fontWeight: 600, whiteSpace: 'nowrap',
            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
            color: 'var(--gv-accent, inherit)', textDecoration: 'underline',
            font: 'inherit',
          }}
        >
          Open Counter
        </button>
      )}
      {showPopup && (
        <OpenCounterPopup
          counters={counters}
          branchId={branchId}
          onClose={() => setShowPopup(false)}
          onOpened={async (sessionId) => {
            setShowPopup(false);
            await onOpened?.(sessionId);
          }}
        />
      )}
    </>
  );
}

function OpenCounterPopup({ counters, branchId, onClose, onOpened }: {
  counters: CounterPickerRow[];
  branchId?: string | null;
  onClose: () => void;
  onOpened: (sessionId: string) => void | Promise<void>;
}) {
  const closed = counters.filter((c) =>
    c.id && !c.open_session_id && c.i_may_open && (!branchId || c.branch_id === branchId));
  const [counterId, setCounterId] = useState(closed.length === 1 ? closed[0].id! : '');
  const [counterInvalid, setCounterInvalid] = useState(false);
  const [newName, setNewName] = useState('Counter 1');
  const [openingGold, setOpeningGold] = useState('');
  const [openingCash, setOpeningCash] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (closed.length > 0 && (!counterId || counterInvalid)) {
      setError('Select the counter to open.');
      return;
    }
    if (closed.length === 0 && !newName.trim()) {
      setError('Enter the counter name.');
      return;
    }
    setBusy(true);
    try {
      let id = counterId;
      if (closed.length === 0) {
        // No counter in this branch yet — create it here, then open it.
        let targetBranchId = branchId ?? counters[0]?.branch_id ?? null;
        if (!targetBranchId) {
          const me = await api<{ branchId?: string | null }>('/auth/me');
          targetBranchId = me.branchId ?? null;
        }
        if (!targetBranchId) throw new Error('No branch is assigned to your account.');
        const created = await api<{ id: string }>('/counters', {
          method: 'POST',
          body: JSON.stringify({ branchId: targetBranchId, name: newName.trim() }),
        });
        id = created.id;
      }
      const opened = await api<{ sessionId: string }>(`/counters/${id}/open`, {
        method: 'POST',
        body: JSON.stringify({
          openingGold: openingGold || '0',
          openingCash: openingCash || '0',
        }),
      });
      await onOpened(opened.sessionId);
    } catch (err: any) {
      setError(err?.message ?? 'Could not open the counter session.');
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog title="Open Counter" onCancel={busy ? () => {} : onClose}>
      <form onSubmit={submit} noValidate>
        {closed.length > 1 ? (
          <div className="gv-field">
            <label>Counter</label>
            <SearchSelect
              ariaLabel="Counter"
              placeholder="Select counter…"
              emptyText="No counter found"
              value={counterId}
              options={closed.map((c) => ({ id: c.id!, label: c.name ?? 'Counter', searchText: c.name }))}
              onChange={(id) => setCounterId(id)}
              onInvalidChange={setCounterInvalid}
            />
          </div>
        ) : closed.length === 1 ? (
          <div className="gv-field">
            <label>Counter</label>
            <LockedInput value={closed[0].name ?? 'Counter'} aria-label="Counter" />
          </div>
        ) : (
          <div className="gv-field">
            <label>Counter name</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Counter 1"
              aria-label="Counter name"
              maxLength={80}
            />
          </div>
        )}
        <div className="gv-field">
          <label>Opening gold (g)</label>
          <NumericInput
            kind="gold"
            label="Opening gold (g)"
            aria-label="Opening gold (g)"
            placeholder="0.000"
            value={openingGold}
            onChange={(e) => setOpeningGold(e.target.value)}
          />
        </div>
        <div className="gv-field">
          <label>Opening cash (Rs)</label>
          <NumericInput
            kind="amount"
            label="Opening cash (Rs)"
            aria-label="Opening cash (Rs)"
            placeholder="0"
            value={openingCash}
            onChange={(e) => setOpeningCash(e.target.value)}
          />
        </div>
        {error && <p className="gv-error" role="alert">{error}</p>}
        <div className="gv-dialog-actions">
          <button type="button" className="gv-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="gv-btn" disabled={busy} data-gv-no-save-confirm>
            {busy ? <><VaultWheel size="sm" /> Opening…</> : 'Open session'}
          </button>
        </div>
      </form>
    </ConfirmDialog>
  );
}
