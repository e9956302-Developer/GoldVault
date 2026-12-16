'use client';
import { useMemo, useState } from 'react';
import { SearchSelect } from './search-select';
import {
  NO_BRANCH_MESSAGE,
  assignedBranchesOf,
  branchLabel,
  resolveSelectedBranchId,
  type AssignedBranch,
  type MeBranchInfo,
} from '../lib/assigned-branch';

export { NO_BRANCH_MESSAGE };
export type { AssignedBranch, MeBranchInfo };

/**
 * Working-branch state for a transaction page, from /auth/me.
 *
 * - branches: assignedBranches (fallback: home branch object, then the
 *   resolved branchId) — see lib/assigned-branch.ts.
 * - branchId: the selected branch, defaulting to the resolved / home /
 *   primary assigned branch. A Manager with no home branch but an
 *   assigned Main Branch therefore lands on Main Branch and the page
 *   works; switching the selector re-drives counter sessions, the list
 *   query and the save bodies that read branchId.
 * - noBranch: /auth/me has loaded and the account truly has no branch
 *   assigned — the page shows NoBranchGuidance instead of its form.
 */
export function useAssignedBranch(me: MeBranchInfo | null | undefined) {
  const branches = useMemo(() => assignedBranchesOf(me), [me]);
  const [picked, setPicked] = useState('');
  const branchId = resolveSelectedBranchId(branches, me, picked);
  return {
    branches,
    branchId,
    /** Ignore empty picks: clearing the field must not strand the page
     *  without a branch — the current selection stands. */
    setBranchId: (id: string) => { if (id) setPicked(id); },
    noBranch: me != null && branches.length === 0,
    selectedBranch: branches.find((b) => b.id === branchId) ?? null,
  };
}

/**
 * Branch picker for transaction pages: a SearchSelect with code–name
 * labels, rendered ONLY when more than one branch is assigned. With a
 * single assigned branch there is nothing to choose, so no selector is
 * shown and the page simply works in that branch.
 */
export function BranchSelector({ branches, value, onChange, onInvalidChange, disabled = false }: {
  branches: AssignedBranch[];
  value: string;
  onChange: (id: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  disabled?: boolean;
}) {
  if (branches.length <= 1) return null;
  return (
    <div className="gv-field" style={{ maxWidth: '24rem' }}>
      <label>Branch</label>
      <SearchSelect
        ariaLabel="Branch"
        placeholder="Select branch…"
        emptyText="No branch found"
        allowClear={false}
        disabled={disabled}
        value={value}
        options={branches.map((b) => ({
          id: b.id,
          label: branchLabel(b),
          searchText: `${b.code ?? ''} ${b.name}`,
        }))}
        onChange={onChange}
        onInvalidChange={onInvalidChange}
      />
    </div>
  );
}

/** Shown when the account has no branch assigned at all. */
export function NoBranchGuidance() {
  return <p className="gv-error">{NO_BRANCH_MESSAGE}</p>;
}
