// Single-branch employee resolution (owner ruling, 16 Dec 2026).
//
// Each employee belongs to ONE branch only. The Manager/Employee portal
// has no branch selection anywhere: the working branch is fixed from
// /auth/me (assignedBranches / home branch / resolved branchId) and is
// shown as a plain label. Company Admin (Owner) and SaaS Admin keep
// branch selection for management/reporting across branches.
//
// An account may be assigned to a branch (Staff > branch) without a home
// branch — e.g. a Manager assigned to Main Branch whose home_branch_id
// is null — so resolution reads the ASSIGNED branches exposed on
// /auth/me (assignedBranches: [{ id, name, code, isPrimary }]), not the
// home branch alone: gating on me.branchId locked such accounts out
// with "Your account is not linked to a branch" even though a branch was
// assigned. The API also resolves branchId from the employee's single
// branch; the web still sends that fixed branchId explicitly (list
// query and create/update/return bodies) and counter sessions follow it.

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
  /** Role names, when the payload carries them (Owner = Company Admin). */
  roles?: string[] | null;
  /** Effective rights; '*' is the Owner management grant. */
  rights?: string[] | null;
}

export const NO_BRANCH_MESSAGE =
  'No branch assigned — ask Company Admin to assign a branch in Staff';

/**
 * Company Admin / SaaS Admin accounts select branches for management
 * and reporting. Everyone else is branch staff with one fixed branch.
 * Owner is identified the same way the shell does (role 'Owner'); the
 * '*' management grant is accepted too, matching the Visits page.
 */
export function isManagementAccount(me: MeBranchInfo | null | undefined): boolean {
  if (!me) return false;
  const roles = me.roles ?? [];
  if (roles.includes('Owner') || roles.includes('SaaS Admin')) return true;
  return (me.rights ?? []).includes('*');
}

/** Code–name label, the app-wide category/branch display form. */
export function branchLabel(b: { name: string; code?: string | null }): string {
  return b.code ? `${b.code} - ${b.name}` : b.name;
}

/**
 * The branch(es) this account is assigned to, in payload order:
 * assignedBranches when present; else the home branch object; else a
 * bare entry for the resolved branchId. Empty only when the account
 * truly has no branch (the guidance-error case). Under the
 * single-branch ruling this holds exactly one branch for branch staff;
 * a legacy multi-assignment still resolves deterministically below.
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
 * The employee's single fixed branch: the API-resolved branchId when it
 * is one of the assigned branches (that already encodes
 * home-then-primary), else the primary assigned branch, else the first
 * assigned branch. There is no user pick to honour any more.
 */
export function defaultBranchIdOf(
  branches: AssignedBranch[],
  me: MeBranchInfo | null | undefined,
): string {
  if (branches.length === 0) return '';
  if (me?.branchId && branches.some((b) => b.id === me.branchId)) return me.branchId;
  return (branches.find((b) => b.isPrimary) ?? branches[0]).id;
}

/** The employee's single fixed branch id from /auth/me ('' = none). */
export function singleBranchIdOf(me: MeBranchInfo | null | undefined): string {
  return defaultBranchIdOf(assignedBranchesOf(me), me);
}

/**
 * Kept for callers that still pass a pick: the pick is honoured only
 * while it is an assigned branch, otherwise the fixed default. New
 * code uses defaultBranchIdOf / singleBranchIdOf — no page offers a
 * branch pick to branch staff any more.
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
 * Fixed branch for pages that list company branches from
 * /company/profile (gold-cash, sales, expenses, …): branch staff get
 * their single assigned branch — never another company branch, and ''
 * (the no-branch guidance case) when none is assigned. Management
 * accounts keep the previous first-profile-branch default; their
 * pickers stay available where the page is a management page.
 */
export function preferredBranchId(
  me: MeBranchInfo | null | undefined,
  profileBranches: { id: string }[],
): string {
  const assigned = assignedBranchesOf(me);
  if (assigned.length > 0) return defaultBranchIdOf(assigned, me);
  if (isManagementAccount(me)) return profileBranches[0]?.id ?? '';
  return '';
}
