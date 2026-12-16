import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AssignedBranch, AuthedUser } from './auth.types';
import { hasRight, isOwner } from './rights';

/**
 * Central branch resolution (owner bugs/rulings, 16 Dec 2026).
 *
 * First a Manager assigned Main Branch in Staff (employee_branches) but
 * with a NULL home branch (employees.branch_id) was refused by Gold Cast
 * and every sibling transaction page with "Your account is not linked to
 * a branch", because each service read only the home branch and ignored
 * the assignments. AuthGuard therefore loads the assignments and
 * resolves the account's working branch onto AuthedUser:
 *   branchId         = live home branch if valid, else the primary
 *                      assigned branch, else the first assigned live
 *                      branch of the same company, else null;
 *   homeBranchId     = employees.branch_id exactly as stored;
 *   assignedBranches = live same-company employee_branches rows.
 *
 * Then the owner ruled an employee belongs to a SINGLE branch only
 * (migration 0067 collapses employee_branches to one row per employee
 * and enforces it with a unique index). So for branch staff the branch
 * is never a client choice: resolveAccountBranch always returns the
 * employee's one branch, accepts a client-sent branchId only when it IS
 * that branch, and refuses any other with 403. The only exception is a
 * management account — Owner ('*' / Owner role), a company_admin.manage
 * holder, or SaaS Admin (platform) — which may still name any
 * same-company branch where it could before (Branches page gold rate,
 * dashboard, visits/audit reporting); downstream queries still prove
 * the named branch belongs to the caller's company.
 */

export const NO_BRANCH_MESSAGE =
  'Your account is not linked to a branch — ask Company Admin to assign a branch in Staff';

export const WRONG_BRANCH_MESSAGE =
  'That branch is not your branch — you belong to a single branch and can only work in it';

/** Management exception to single-branch enforcement: Owner, a
 *  company_admin.manage holder (revoke-aware via hasRight), or the
 *  platform SaaS Admin. Everyone else is branch staff with one branch. */
export function isBranchManagementAccount(user: AuthedUser): boolean {
  return user.isPlatform === true || isOwner(user) || hasRight(user, 'company_admin.manage');
}

/** Guard-side pick: live home wins, then primary assigned, then first
 *  assigned (assignedBranches arrive primary-first from the guard query).
 *  Post-0067 there is at most one assigned row, so this is simply the
 *  employee's single branch (or the live home branch). */
export function pickResolvedBranchId(
  homeBranchId: string | null | undefined,
  homeIsLive: boolean,
  assignedBranches: AssignedBranch[],
): string | null {
  if (homeBranchId && homeIsLive) return homeBranchId;
  const primary = assignedBranches.find((b) => b.isPrimary);
  return primary?.id ?? assignedBranches[0]?.id ?? null;
}

/** The account's own single branch as carried on AuthedUser: the
 *  guard-resolved branchId, falling back to primary/first assigned for
 *  callers built without the guard, then to a lone home branch. */
export function ownBranchId(user: AuthedUser): string | null {
  const assigned = user.assignedBranches ?? [];
  return (
    user.branchId
    ?? assigned.find((b) => b.isPrimary)?.id
    ?? assigned[0]?.id
    // Legacy caller carrying only a home branch (no guard fields).
    ?? (user.assignedBranches === undefined ? user.homeBranchId ?? null : null)
  );
}

/**
 * Resolve the branch a transaction/list/rate call acts on.
 * - Branch staff: always their single branch. A client-sent branchId
 *   equal to it is accepted; a different one is refused 403; no branch
 *   on the account is refused with guidance to get one assigned.
 * - Management exception (Owner / company_admin.manage / SaaS Admin):
 *   a named branch is honoured as before (company scope is still
 *   proven by the caller's queries); unnamed falls back to their own
 *   branch, else the same no-branch guidance.
 */
export function resolveAccountBranch(
  user: AuthedUser,
  requestedBranchId?: string | null,
): string {
  const requested = requestedBranchId?.trim() ? requestedBranchId.trim() : null;
  if (isBranchManagementAccount(user)) {
    const resolved = requested ?? ownBranchId(user);
    if (!resolved) throw new BadRequestException(NO_BRANCH_MESSAGE);
    return resolved;
  }
  const own = ownBranchId(user);
  if (!own) throw new BadRequestException(NO_BRANCH_MESSAGE);
  if (requested && requested !== own) {
    throw new ForbiddenException(WRONG_BRANCH_MESSAGE);
  }
  return own;
}

/**
 * Optional branch filter for list endpoints: branch staff are always
 * scoped to their single branch (a different client-sent branchId is
 * refused 403, exactly as on create); management accounts keep the
 * filter as sent — a named branch, or null for all company branches.
 */
export function branchScopeForList(
  user: AuthedUser,
  requestedBranchId?: string | null,
): string | null {
  if (isBranchManagementAccount(user)) {
    return requestedBranchId?.trim() ? requestedBranchId.trim() : null;
  }
  return resolveAccountBranch(user, requestedBranchId);
}
