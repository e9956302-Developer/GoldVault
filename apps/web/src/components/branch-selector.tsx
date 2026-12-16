'use client';
import { useMemo } from 'react';
import {
  NO_BRANCH_MESSAGE,
  assignedBranchesOf,
  defaultBranchIdOf,
  type AssignedBranch,
  type MeBranchInfo,
} from '../lib/assigned-branch';

export { NO_BRANCH_MESSAGE };
export type { AssignedBranch, MeBranchInfo };

/**
 * Fixed working branch for a transaction page, from /auth/me.
 *
 * Single-branch employee (owner ruling, 16 Dec 2026): branch staff
 * belong to exactly one branch and never select one. branchId is that
 * branch (resolved / home / primary assigned — see
 * lib/assigned-branch.ts); it drives counter sessions, the list query
 * and the save bodies that read branchId. noBranch: /auth/me has
 * loaded and the account truly has no branch assigned — the page shows
 * NoBranchGuidance instead of its form. The branch name itself is
 * shown in the side menu only — never as a page label (owner,
 * 16 Dec 2026).
 */
export function useAssignedBranch(me: MeBranchInfo | null | undefined) {
  const branches = useMemo(() => assignedBranchesOf(me), [me]);
  const branchId = defaultBranchIdOf(branches, me);
  return {
    branches,
    branchId,
    noBranch: me != null && branches.length === 0,
    selectedBranch: branches.find((b) => b.id === branchId) ?? null,
  };
}

/** Shown when the account has no branch assigned at all. */
export function NoBranchGuidance() {
  return <p className="gv-error">{NO_BRANCH_MESSAGE}</p>;
}
