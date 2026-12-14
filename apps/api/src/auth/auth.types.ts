export interface AuthedUser {
  employeeId: string;
  companyId: string;
  branchId: string | null; // the account's own branch (employees.branch_id); every account belongs to exactly one branch
  sessionId: string;
  deviceId: string | null;
  isPlatform: boolean; // platform-company employee holding the NULL-company 'SaaS Admin' role (Lane E)
  roles: string[];
  rights: string[]; // effective right keys (roles + individual grants - revokes); '*' = all management (Owner) / all (platform)
  revokedRights?: string[]; // individual revokes — win over role, grant and '*'
  modules: string[]; // package module keys for THIS account: home-branch snapshot for branch staff, union of all branches for Owner; empty = legacy/grandfathered
  pages: string[]; // package page keys, resolved like modules; empty = not page-gated (legacy/grandfathered)
  totpPending: boolean; // must complete TOTP enrollment before anything else (spec section 16)
}
