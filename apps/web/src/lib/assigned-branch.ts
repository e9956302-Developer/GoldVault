// Assigned-branch resolution for transaction pages (16 Dec 2026).
//
// An account may be assigned to branches (Staff > branch assignment)
// without a home branch — e.g. a Manager assigned to Main Branch whose
// home_branch_id is null. Transaction pages must therefore resolve the
// working branch from the ASSIGNED branches exposed on /auth/me
// (assignedBranches: [{ id, name, code, isPrimary }]), not from the home
// branch alone: gating on me.branchId locked such accounts out with
// "Your account is not linked to a branch" even though a branch was
// assigned. The API also resolves branchId from the assigned branches;
// the web still sends the selected branchId explicitly (list query and
// create/update/return bodies) so a multi-branch account works in the
// branch it picked, and counter sessions follow the same selection.

export interface AssignedBranch {
  id: string;
  name: string;
  code?: string | null;
  isPrimary?: boolean;
}

/** The /auth/me fields branch resolution reads. All optional so older
 *  payloads (home branch only) still resolve through the fallbacks. */
export interface MeBranchInfo {
  /** Resolved working branch from the API (home, else primary assigned). */
  branchId?: string | null;
  /** Home branch object, when the payload carries one. */
  branch?: { id: string; name: string; code?: string | null } | null;
  assignedBranches?: AssignedBranch[] | null;
}

export const NO_BRANCH_MESSAGE =
  'No branch assigned — ask Company Admin to assign a branch in Staff';

/** Code–name label, the app-wide category/branch display form. */
export function branchLabel(b: AssignedBranch): string {
  return b.code ? `${b.code} - ${b.name}` : b.name;
}

/**
 * The branches this account may work in, in payload order:
 * assignedBranches when present; else the home branch object; else a
 * bare entry for the resolved branchId. Empty only when the account
 * truly has no branch (the guidance-error case).
 */
export function assignedBranchesOf(me: MeBranchInfo | null | undefined): AssignedBranch[] {
  if (!me) return [];
  const seen = new Set<string>();
  const out: AssignedBranch[] = [];
  for (const b of me.assignedBranches ?? []) {
    if (!b?.id || seen.has(b.id)) continue;
    seen.add(b.id);
    out.push({ id: b.id, name: b.name ?? '', code: b.code ?? null, isPrimary: !!b.isPrimary });
  }
  if (out.length > 0) return out;
  if (me.branch?.id) {
    return [{ id: me.branch.id, name: me.branch.name ?? '', code: me.branch.code ?? null, isPrimary: true }];
  }
  if (me.branchId) return [{ id: me.branchId, name: '', code: null, isPrimary: true }];
  return [];
}

/**
 * Default working branch: the API-resolved branchId when it is one of
 * the assigned branches (that already encodes home-then-primary), else
 * the primary assigned branch, else the first assigned branch.
 */
export function defaultBranchIdOf(
  branches: AssignedBranch[],
  me: MeBranchInfo | null | undefined,
): string {
  if (branches.length === 0) return '';
  if (me?.branchId && branches.some((b) => b.id === me.branchId)) return me.branchId;
  return (branches.find((b) => b.isPrimary) ?? branches[0]).id;
}

/**
 * The selected branch: the user's pick while it is still an assigned
 * branch, otherwise the default. A cleared/stale pick therefore falls
 * back to the default instead of leaving the page branchless.
 */
export function resolveSelectedBranchId(
  branches: AssignedBranch[],
  me: MeBranchInfo | null | undefined,
  picked: string,
): string {
  if (picked && branches.some((b) => b.id === picked)) return picked;
  return defaultBranchIdOf(branches, me);
}

/**
 * Preferred default for pages that already list company branches from
 * /company/profile (gold-cash, sales, expenses, …): the resolved /
 * primary ASSIGNED branch when the account has assignments, else the
 * first profile branch (the previous behaviour, kept for accounts with
 * no assignments such as an owner). Fixes the default landing on an
 * unassigned first branch for a Manager assigned elsewhere.
 */
export function preferredBranchId(
  me: MeBranchInfo | null | undefined,
  profileBranches: { id: string }[],
): string {
  const assigned = assignedBranchesOf(me);
  if (assigned.length > 0) return defaultBranchIdOf(assigned, me);
  return profileBranches[0]?.id ?? '';
}
