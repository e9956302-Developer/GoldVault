'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMyRevokedRights, useMyRights, useMyRoles } from './permission-matrix';

export interface CounterPickerRow {
  branch_id: string;
  open_session_id: string | null;
  i_may_open?: boolean;
}

/**
 * May this employee use the Open Counter link? (owner, 16 Dec 2026)
 * - A closed counter they may open (server i_may_open: assigned, or
 *   counters.manage / '*' employee) in the form's branch, OR
 * - counters.manage itself: with NO counter in the branch at all
 *   (none created yet, or all deleted) there is no closed row to key
 *   off, but manage can create a counter and open it — the link must
 *   still show, or the branch can never get its first session from a
 *   transaction form. The picker list is scoped to the employee's own
 *   branch, so a non-empty list with no row in the form's branch means
 *   the form belongs to another branch (return forms) — creating a
 *   counter at home would not help there, so no link then.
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
 * "No counter session is open…" message with an Open Counter link
 * beside it (owner, 16 Dec 2026) — shown only when this employee may
 * actually open (or create and open) a counter; see
 * openCounterLinkVisible. The link carries returnTo so opening the
 * session returns to this form.
 */
export function NoCounterSessionText({ counters, branchId, message }: {
  counters: CounterPickerRow[];
  branchId?: string | null;
  message?: string;
}) {
  const pathname = usePathname();
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const roles = useMyRoles();
  const canOpen = openCounterLinkVisible(counters, branchId, rights, revoked, roles);
  return (
    <>
      {message ?? 'No counter session is open for your branch.'}
      {canOpen && (
        <Link
          href={`/counters?returnTo=${encodeURIComponent(pathname ?? '/')}`}
          style={{ marginLeft: '0.5rem', fontWeight: 600, whiteSpace: 'nowrap' }}
        >
          Open Counter
        </Link>
      )}
    </>
  );
}
