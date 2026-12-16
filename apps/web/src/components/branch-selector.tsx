'use client';
import { useMemo } from 'react';
import {
  NO_BRANCH_MESSAGE,
  assignedBranchesOf,
  branchLabel,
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
 * NoBranchGuidance instead of its form.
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

/**
 * Read-only branch field: the employee's fixed branch as a plain
 * code–name label. Rendered as a read-only input so form Enter chains
 * and F8 focus targets that point at the old picker keep working —
 * there is no dropdown and nothing to select.
 */
export function BranchReadOnlyInput({ branches, value, ariaLabel = 'Branch', placeholder = NO_BRANCH_MESSAGE }: {
  branches: { id: string; name: string; code?: string | null }[];
  value: string;
  ariaLabel?: string;
  placeholder?: string;
}) {
  const branch = branches.find((b) => b.id === value) ?? null;
  return (
    <input
      aria-label={ariaLabel}
      readOnly
      value={branch ? branchLabel(branch) : ''}
      placeholder={placeholder}
    />
  );
}

/**
 * The fixed branch as a labelled field, for pages that showed the old
 * branch picker as its own block. Shows the code–name label; renders
 * nothing when there is no branch (the page shows NoBranchGuidance).
 */
export function BranchLabel({ branches, value, label = 'Branch' }: {
  branches: { id: string; name: string; code?: string | null }[];
  value: string;
  label?: string;
}) {
  const branch = branches.find((b) => b.id === value) ?? null;
  if (!branch) return null;
  return (
    <div className="gv-field" style={{ maxWidth: '24rem' }}>
      <label>{label}</label>
      <BranchReadOnlyInput branches={branches} value={value} ariaLabel={label} />
    </div>
  );
}

/** Shown when the account has no branch assigned at all. */
export function NoBranchGuidance() {
  return <p className="gv-error">{NO_BRANCH_MESSAGE}</p>;
}
