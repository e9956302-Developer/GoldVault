import { ForbiddenException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, isManagementOnlyAccount } from '../auth/rights';

/**
 * Counter-bound employee (owner plan, 24 Dec 2026; migration 0077).
 * A branch employee is assigned EXACTLY ONE counter
 * (employee_counters, unique per employee) and may open sessions /
 * post transactions only on that counter. A Manager (counters.manage
 * holder, revoke-aware) or a '*' employee account is authorised for
 * every counter in their branch; Company Admin (Owner) accounts
 * never operate. Reassignment is Manager/Owner work through
 * CountersService.assign — audited, refused while the employee has
 * an open session, effective from the next session.
 *
 * This module is the one definition of "may use any counter" and
 * the own-counter assertions every transaction service shares.
 * The posting service receives the same verdict as plain context
 * ({ employeeId, mayUseAnyCounter }) so it stays auth-free.
 */
export function mayUseAnyCounter(user: AuthedUser): boolean {
  if (isManagementOnlyAccount(user)) return false;
  return hasRight(user, 'counters.manage') || user.rights.includes('*');
}

/**
 * Who may CHOOSE a counter outside their own work (hide-counter-
 * options plan): Manager / '*' employee (mayUseAnyCounter), the
 * Company Admin (Owner) for reports and admin assignment — who
 * still never operates a counter, hence mayUseAnyCounter stays
 * false for them — and SaaS Admin (platform). A plain bound
 * employee gets their one assigned counter automatically and is
 * refused any other; the only counter choices left to them are a
 * transfer destination / approval, which the transfer services
 * gate separately.
 */
export function mayChooseAnyCounter(user: AuthedUser): boolean {
  return user.isPlatform || isManagementOnlyAccount(user) || mayUseAnyCounter(user);
}

/** Posting context fragment naming the acting employee + verdict. */
export function counterActor(user: AuthedUser): { employeeId: string; mayUseAnyCounter: boolean } {
  return { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) };
}

export const OWN_COUNTER_MESSAGE =
  'This counter session belongs to another counter — you can only work on your assigned counter. Ask your Manager to reassign you if needed.';

/**
 * Own-counter gate for a counter session a transaction is about to
 * use (draft create/edit, post, return, visit). No session = no
 * gate (counter-less documents keep posting to the employee's /
 * branch default counter allocation in the posting service).
 * Manager-authorised accounts pass for any counter in the branch;
 * a plain branch employee passes only for their one assigned
 * counter. Returns the session row (counter/branch) or null.
 */
export async function assertOwnCounterSession(
  client: PoolClient, user: AuthedUser, sessionId?: string | null,
): Promise<{ id: string; counter_id: string; branch_id: string } | null> {
  if (!sessionId) return null;
  const res = await client.query(
    `SELECT s.id, s.counter_id, s.branch_id,
            (ec.employee_id IS NOT NULL) AS is_mine
       FROM counter_sessions s
       LEFT JOIN employee_counters ec
         ON ec.counter_id = s.counter_id AND ec.employee_id = $3
      WHERE s.id = $1 AND s.company_id = $2`,
    [sessionId, user.companyId, user.employeeId],
  );
  const row = res.rows[0];
  if (!row) return null; // ownership/live checks elsewhere name a missing session
  if (user.branchId && row.branch_id !== user.branchId && !user.isPlatform) {
    throw new ForbiddenException(OWN_COUNTER_MESSAGE);
  }
  if (!mayUseAnyCounter(user) && !row.is_mine) {
    throw new ForbiddenException(OWN_COUNTER_MESSAGE);
  }
  return row;
}

/** Own-counter gate for a bare counter id (opening allocation,
 *  balance preview selection). Same verdicts as the session gate. */
export async function assertOwnCounter(
  client: PoolClient, user: AuthedUser, counterId?: string | null,
): Promise<{ id: string; branch_id: string; name: string } | null> {
  if (!counterId) return null;
  const res = await client.query(
    `SELECT c.id, c.branch_id, c.name,
            (ec.employee_id IS NOT NULL) AS is_mine
       FROM cash_counters c
       LEFT JOIN employee_counters ec
         ON ec.counter_id = c.id AND ec.employee_id = $3
      WHERE c.id = $1 AND c.company_id = $2 AND c.deleted_at IS NULL`,
    [counterId, user.companyId, user.employeeId],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (user.branchId && row.branch_id !== user.branchId && !user.isPlatform) {
    throw new ForbiddenException(OWN_COUNTER_MESSAGE);
  }
  if (!mayUseAnyCounter(user) && !row.is_mine) {
    throw new ForbiddenException(OWN_COUNTER_MESSAGE);
  }
  return row;
}

/** The employee's one assigned counter (live, same company), or null. */
export async function assignedCounter(
  client: PoolClient, companyId: string, employeeId: string,
): Promise<{ counter_id: string; branch_id: string; name: string } | null> {
  const res = await client.query(
    `SELECT c.id AS counter_id, c.branch_id, c.name
       FROM employee_counters ec
       JOIN cash_counters c ON c.id = ec.counter_id AND c.company_id = $1
       JOIN employees e ON e.id = ec.employee_id AND e.company_id = $1
      WHERE ec.employee_id = $2 AND c.deleted_at IS NULL
      LIMIT 1`,
    [companyId, employeeId],
  );
  return res.rows[0] ?? null;
}

export interface CounterChoice {
  /** Effective counter id to filter/post with (null = no counter
   *  filter: a chooser who named none, or a plain employee with no
   *  counter assigned yet). */
  counterId: string | null;
  /** True when a plain bound employee's own counter was forced. */
  forcedOwn: boolean;
  /** mayChooseAnyCounter verdict, for option-list filtering. */
  mayChoose: boolean;
  assigned: { counter_id: string; branch_id: string; name: string } | null;
}

/**
 * Resolve a client-named counter for reports / inventory filters.
 * Choosers (Manager/Owner/SaaS) keep their choice, including none.
 * A plain employee naming another counter is refused; naming none
 * (or their own) resolves to their assigned counter automatically.
 * A plain employee with no counter assigned yet naming one is
 * refused (it is not theirs); naming none stays unfiltered, as
 * before, until a Manager assigns them a counter.
 */
export async function resolveCounterChoice(
  client: PoolClient, user: AuthedUser, requested?: string | null,
): Promise<CounterChoice> {
  if (mayChooseAnyCounter(user)) {
    return { counterId: requested || null, forcedOwn: false, mayChoose: true, assigned: null };
  }
  const assigned = await assignedCounter(client, user.companyId, user.employeeId);
  if (requested && requested !== assigned?.counter_id) {
    throw new ForbiddenException(OWN_COUNTER_MESSAGE);
  }
  return {
    counterId: assigned?.counter_id ?? null,
    forcedOwn: !!assigned,
    mayChoose: false,
    assigned,
  };
}

/**
 * Opening-line gate: every counter a plain employee names on a line
 * must be their assigned counter (create/edit/post/party-creation
 * opening alike — a draft a Manager wrote naming another counter
 * cannot be posted by a plain employee either). Choosers keep any
 * live counter of the document's branch (branch/company validity
 * is asserted by the caller). Unnamed lines pass: posting allocates
 * the poster's own counter for a plain employee.
 */
export async function assertNamedCountersAreOwn(
  client: PoolClient, user: AuthedUser,
  counterIds: (string | null | undefined)[],
): Promise<void> {
  const wanted = [...new Set(counterIds.filter((x): x is string => !!x))];
  if (wanted.length === 0 || mayChooseAnyCounter(user)) return;
  const assigned = await assignedCounter(client, user.companyId, user.employeeId);
  if (wanted.some((id) => id !== assigned?.counter_id)) {
    throw new ForbiddenException(OWN_COUNTER_MESSAGE);
  }
}
