/** The live branch assigned to the account in Staff (employee_branches).
 *  Single-branch ruling (16 Dec 2026, migration 0067): at most one row
 *  per employee, so assignedBranches carries 0 or 1 entries. */
export interface AssignedBranch {
  id: string;
  name: string;
  code: string;
  isPrimary: boolean;
}

export interface AuthedUser {
  employeeId: string;
  companyId: string;
  // RESOLVED working branch (AuthGuard, branch-resolution.ts): the live
  // home branch when valid, else the primary assigned branch, else the
  // first assigned live branch of the same company, else null. This is
  // what transactions act on — an account assigned a branch in Staff
  // works even when its home branch (employees.branch_id) is NULL.
  branchId: string | null;
  homeBranchId?: string | null; // employees.branch_id exactly as stored
  assignedBranches?: AssignedBranch[]; // live same-company employee_branches (0 or 1), primary first
  sessionId: string;
  deviceId: string | null;
  isPlatform: boolean; // platform-company employee holding the NULL-company 'SaaS Admin' role (Lane E)
  roles: string[];
  rights: string[]; // effective right keys (roles + individual grants - revokes); '*' = all management (Owner) / all (platform)
  revokedRights?: string[]; // individual revokes — win over role, grant and '*'
  modules: string[]; // package module keys for THIS account: resolved-branch snapshot for branch staff, union of all branches for Owner; empty = legacy/grandfathered
  pages: string[]; // package page keys, resolved like modules; empty = not page-gated (legacy/grandfathered)
  totpPending: boolean; // must complete TOTP enrollment before anything else (spec section 16)
}
