export interface AuthedUser {
  employeeId: string;
  companyId: string;
  branchId: string | null; // the account's own branch (employees.branch_id); every account belongs to exactly one branch
  sessionId: string;
  deviceId: string | null;
  isPlatform: boolean; // holds a platform role (roles.company_id IS NULL), e.g. SaaS Admin
  roles: string[];
  rights: string[]; // right keys; '*' = all (platform admin)
  modules: string[]; // the company's granted module keys (company_modules); empty = legacy/grandfathered company
  pages: string[]; // the company's granted page keys (company_pages); empty = not page-gated (legacy/grandfathered)
  totpPending: boolean; // must complete TOTP enrollment before anything else (spec section 16)
}
