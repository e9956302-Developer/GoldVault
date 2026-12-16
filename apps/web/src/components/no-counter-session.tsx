'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMyRevokedRights, useMyRights } from './permission-matrix';

export interface CounterPickerRow {
  branch_id: string;
  open_session_id: string | null;
  i_may_open?: boolean;
}

/**
 * "No counter session is open…" message with an Open Counter link
 * beside it (owner, 16 Dec 2026) — shown only when this employee may
 * actually open a counter: i_may_open from the counters picker
 * (assigned to a closed counter in the branch, or counters.manage /
 * '*' employee — Manager runs the branch counters) AND holding a
 * counters right so the Counters page itself is reachable. The link
 * carries returnTo so opening the session returns to this form.
 */
export function NoCounterSessionText({ counters, branchId, message }: {
  counters: CounterPickerRow[];
  branchId?: string | null;
  message?: string;
}) {
  const pathname = usePathname();
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const assignedClosed = counters.some((c) =>
    !c.open_session_id && c.i_may_open && (!branchId || c.branch_id === branchId));
  const countersRight = !!rights && !revoked.includes('counters.view')
    && (rights.includes('*') || rights.some((r) => r.startsWith('counters.')));
  const canOpen = assignedClosed && countersRight;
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
