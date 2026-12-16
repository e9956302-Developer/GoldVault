import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AssignedBranch, AuthedUser } from './auth.types';

/**
 * Central branch resolution (owner bug, 16 Dec 2026): a Manager assigned
 * to Main Branch in Staff (employee_branches) but with a NULL home branch
 * (employees.branch_id) was refused by Gold Cast and every sibling
 * transaction page with "Your account is not linked to a branch", because
 * each service read only the home branch and ignored the assignments.
 *
 * AuthGuard is the one place that loads the assignments and resolves the
 * account's working branch onto AuthedUser:
 *   branchId         = live home branch if valid, else the primary
 *                      assigned branch, else the first assigned live
 *                      branch of the same company, else null;
 *   homeBranchId     = employees.branch_id exactly as stored;
 *   assignedBranches = live same-company employee_branches rows.
 * Every other user.branchId reader (melting, repairs, visits, party
 * opening, product SKU, dashboard, modules snapshot) therefore gets the
 * resolved branch automatically. Services that accept an explicit
 * branch choice resolve it through resolveAccountBranch below so the
 * requested branch is always one the account is actually assigned to
 * (or its home branch) — never an arbitrary same-company branch.
 */

export const NO_BRANCH_MESSAGE =
  'Your account is not linked to a branch — ask Company Admin to assign a branch in Staff';

/** Guard-side pick: live home wins, then primary assigned, then first
 *  assigned (assignedBranches arrive primary-first from the guard query). */
export function pickResolvedBranchId(
  homeBranchId: string | null | undefined,
  homeIsLive: boolean,
  assignedBranches: AssignedBranch[],
): string | null {
  if (homeBranchId && homeIsLive) return homeBranchId;
  const primary = assignedBranches.find((b) => b.isPrimary);
  return primary?.id ?? assignedBranches[0]?.id ?? null;
}

/**
 * Resolve the branch a transaction/list/rate call acts on.
 * - No requested branch: the guard-resolved branchId (falling back to
 *   primary/first assigned for callers built without the guard).
 * - Requested branch: must be an assigned branch or the home branch
 *   (the resolved branchId counts too, for legacy callers that carry
 *   only branchId); anything else is refused with a clear error.
 * - No branch at all: refused with guidance to get one assigned.
 */
export function resolveAccountBranch(
  user: AuthedUser,
  requestedBranchId?: string | null,
): string {
  const assigned = user.assignedBranches ?? [];
  const requested = requestedBranchId?.trim() ? requestedBranchId.trim() : null;
  if (requested) {
    const allowed = new Set<string>(assigned.map((b) => b.id));
    if (user.homeBranchId) allowed.add(user.homeBranchId);
    if (user.branchId) allowed.add(user.branchId);
    if (!allowed.has(requested)) {
      throw new ForbiddenException(
        'That branch is not assigned to your account — choose one of your assigned branches',
      );
    }
    return requested;
  }
  const resolved =
    user.branchId
    ?? assigned.find((b) => b.isPrimary)?.id
    ?? assigned[0]?.id
    // Legacy caller carrying only a home branch (no guard fields).
    ?? (user.assignedBranches === undefined ? user.homeBranchId ?? null : null);
  if (!resolved) throw new BadRequestException(NO_BRANCH_MESSAGE);
  return resolved;
}
