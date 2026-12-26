'use client';
import { useEffect, useState } from 'react';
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
  opened_at?: string | null;
  i_may_open?: boolean;
  is_my_counter?: boolean;
}

/**
 * May this account work on ANY counter (Manager), or only its own
 * bound counter (plain employee)? Mirrors the API's mayUseAnyCounter
 * (counter-binding.ts): counters.manage or a '*' EMPLOYEE account,
 * never the management-only Owner account; an individual revoke of
 * counters.manage wins over both. Owner returns true here only so
 * the plain-employee locking below never applies to it — Owner
 * accounts never reach transaction forms (picker is refused).
 * Null while rights are still loading.
 */
export function mayUseAnyCounterFromRights(
  rights: string[] | null,
  revoked: string[],
  roles: string[] | null,
): boolean | null {
  if (!rights || !roles) return null;
  if (roles.includes('Owner') && !roles.includes('SaaS Admin')) return true;
  if (revoked.includes('counters.manage')) return false;
  return rights.includes('*') || rights.includes('counters.manage');
}

export function useMayUseAnyCounter(): boolean | null {
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const roles = useMyRoles();
  return mayUseAnyCounterFromRights(rights, revoked, roles);
}

/** Enter on a locked counter field: next field/button in DOM order,
 *  never an implicit form submit. The shared Enter chains skip
 *  read-only inputs, so the locked field carries its own step;
 *  Ctrl+Enter stays Save (shell host). */
function lockedCounterEnterNext(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  e.stopPropagation();
  const fields = Array.from(
    document.body.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
    ),
  ).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null);
  const idx = fields.indexOf(e.currentTarget);
  const next = fields[idx + 1];
  if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select(); }
}

export interface CounterFieldOption { id: string; label: string; searchText?: string }

/**
 * Counter field that is a selector only for a Manager
 * (counters.manage / '*' employee). A bound plain employee sees the
 * counter name read-only (LockedInput) — no selector at all. While
 * rights load the read-only form shows, so a plain employee never
 * sees a selector flash; a Manager's selector appears once rights
 * arrive. Pass `locked` to force either form (transfer To fields
 * stay selectors for everyone via CounterSessionField forceSelector,
 * or locked={false} here). Invalid-typed-text state is cleared
 * whenever the field is locked, so a stale invalid flag can never
 * block saving.
 */
export function CounterPickerField({ value, options, onChange, onInvalidChange, ariaLabel, placeholder, emptyText, allowClear, locked, lockedLabel }: {
  value: string;
  options: CounterFieldOption[];
  onChange: (id: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  ariaLabel?: string;
  placeholder?: string;
  emptyText?: string;
  allowClear?: boolean;
  locked?: boolean;
  lockedLabel?: string;
}) {
  const mayAny = useMayUseAnyCounter();
  const isLocked = locked ?? mayAny !== true;
  useEffect(() => {
    if (isLocked) onInvalidChange?.(false);
  });
  if (isLocked) {
    return (
      <LockedInput
        value={lockedLabel ?? options.find((o) => o.id === value)?.label ?? ''}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onKeyDown={lockedCounterEnterNext}
        style={{ width: '100%' }}
      />
    );
  }
  return (
    <SearchSelect
      ariaLabel={ariaLabel}
      placeholder={placeholder}
      emptyText={emptyText}
      value={value}
      options={options}
      onChange={onChange}
      onInvalidChange={onInvalidChange}
      allowClear={allowClear}
    />
  );
}

/**
 * Counter SESSION field for transaction forms. Manager: the usual
 * session selector. Bound plain employee: no selector — their own
 * open session is auto-selected (the session lists pages pass are
 * already i_may_open-filtered, so for a plain employee they hold
 * only their own counter's session; is_my_counter picks it out when
 * present) and the counter name shows read-only. Auto-select also
 * corrects a value left over from an edit load / reset, so a plain
 * employee's document always posts to their own counter.
 * `forceSelector` is the transfer-destination case: choosing the
 * OTHER counter stays a selector for everyone, with no auto-select.
 */
export function CounterSessionField({ sessions, value, onChange, onInvalidChange, ariaLabel = 'Counter', placeholder, emptyText, forceSelector = false, formatOpenedAt }: {
  sessions: CounterPickerRow[];
  value: string;
  onChange: (id: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  ariaLabel?: string;
  placeholder?: string;
  emptyText?: string;
  forceSelector?: boolean;
  formatOpenedAt?: (openedAt: string) => string;
}) {
  const mayAny = useMayUseAnyCounter();
  const plain = mayAny === false;
  const own = sessions.find((c) => c.is_my_counter && c.open_session_id)
    ?? (sessions.length === 1 ? sessions[0] : undefined);
  const ownSessionId = own?.open_session_id ?? '';
  useEffect(() => {
    if (plain && !forceSelector && ownSessionId && value !== ownSessionId) {
      onChange(ownSessionId);
    }
  }, [plain, forceSelector, ownSessionId, value, onChange]);
  const selected = sessions.find((c) => c.open_session_id === value);
  return (
    <CounterPickerField
      value={value}
      options={sessions
        .filter((c) => c.open_session_id)
        .map((c) => ({
          id: c.open_session_id!,
          label: `${c.name ?? 'Counter'} — open since ${c.opened_at && formatOpenedAt ? formatOpenedAt(c.opened_at) : ''}`,
          searchText: c.name,
        }))}
      onChange={onChange}
      onInvalidChange={onInvalidChange}
      ariaLabel={ariaLabel}
      placeholder={placeholder}
      emptyText={emptyText}
      locked={forceSelector ? false : undefined}
      lockedLabel={(plain && own ? own.name : selected?.name ?? own?.name) ?? ''}
    />
  );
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
  // Counter creation is SaaS Admin only (24 Dec 2026): no create-and-open.
  return assignedClosed;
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
  const mayAny = useMayUseAnyCounter();
  const [counterId, setCounterId] = useState(closed.length === 1 ? closed[0].id! : '');
  // Bound plain employee: their one counter is fixed read-only below
  // (auto-selected here, even if legacy data assigned more than one).
  // A Manager keeps the selector even with a single closed counter.
  const plainCounterId = mayAny === false
    ? (closed.find((c) => c.is_my_counter) ?? closed[0])?.id ?? ''
    : '';
  useEffect(() => {
    if (plainCounterId && counterId !== plainCounterId) setCounterId(plainCounterId);
  }, [plainCounterId, counterId]);
  const [counterInvalid, setCounterInvalid] = useState(false);
  const [newName, setNewName] = useState('Counter 1');
  const [openingGold, setOpeningGold] = useState('');
  const [openingCash, setOpeningCash] = useState('');
  useEffect(() => {
    if (mayAny !== true) setCounterInvalid(false);
  }, [mayAny]);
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
    if (closed.length === 0) { setError('No counter is available to open. Counters are created by SaaS Admin.'); return; }
    setBusy(true);
    try {
      const id = counterId;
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
        {closed.length > 0 && mayAny === true ? (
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
        ) : closed.length > 0 ? (
          <div className="gv-field">
            <label>Counter</label>
            <LockedInput
              value={(closed.find((c) => c.id === counterId) ?? closed[0]).name ?? 'Counter'}
              aria-label="Counter"
              onKeyDown={lockedCounterEnterNext}
            />
          </div>
        ) : (
          <p>No counter is available to open. Counters are created by SaaS Admin.</p>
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
