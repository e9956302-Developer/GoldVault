// GoldVault API client. The access token and the persistent device token live
// in localStorage; the device token is generated once per browser and sent on
// login so the server can identify "which system" (spec section 11.2 — a
// browser cannot provide a MAC address, so a named device identity is used).
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

export function getDeviceToken(): string {
  let token = localStorage.getItem('gv-device-token');
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem('gv-device-token', token);
  }
  return token;
}

export function getToken(): string | null {
  return localStorage.getItem('gv-token');
}
export function setToken(token: string | null) {
  if (token) localStorage.setItem('gv-token', token);
  else {
    localStorage.removeItem('gv-token');
    localStorage.removeItem('gv-refresh');
  }
}
export function getRefreshToken(): string | null {
  return localStorage.getItem('gv-refresh');
}
export function setRefreshToken(token: string | null) {
  if (token) localStorage.setItem('gv-refresh', token);
  else localStorage.removeItem('gv-refresh');
}

// Access tokens live 30 minutes (SB5b); the 30-day refresh token rotates on
// every use. api() renews transparently once on a 401 and retries, so screens
// never notice — a failed renewal clears the session and surfaces the error.
let refreshInFlight: Promise<boolean> | null = null;
async function tryRefresh(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch(`${API_URL}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-device-token': getDeviceToken() },
          body: JSON.stringify({ refreshToken }),
        });
        if (!res.ok) return false;
        const body = await res.json().catch(() => ({}));
        if (!body.accessToken || !body.refreshToken) return false;
        setToken(body.accessToken);
        setRefreshToken(body.refreshToken);
        return true;
      } catch {
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

export async function api<T = any>(path: string, options: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const doFetch = async (): Promise<{ res: Response; body: any }> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(options.headers as any) };
    if (options.auth !== false) {
      const token = getToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(`${API_URL}/api${path}`, { ...options, headers });
    const body = await res.json().catch(() => ({}));
    return { res, body };
  };
  let { res, body } = await doFetch();
  if (res.status === 401 && options.auth !== false && !path.startsWith('/auth/')) {
    if (await tryRefresh()) {
      ({ res, body } = await doFetch());
    }
  }
  if (!res.ok) {
    const message = (body as any)?.message ?? `Request failed (${res.status})`;
    const err: any = new Error(Array.isArray(message) ? message.join(', ') : message);
    // Preserve the structured error body (e.g. 409 {code:'PAID_MONTH',...})
    // so callers can branch on it; message behaviour is unchanged.
    err.status = res.status; err.body = body; err.code = (body as any)?.code;
    throw err;
  }
  return body as T;
}

/** Raw-response variant of api() for non-JSON payloads (voucher HTML/PDF,
 * file downloads): same base URL, bearer token and one transparent
 * refresh-and-retry on a 401. Throws with the server's message on failure. */
export async function apiRaw(path: string, options: RequestInit = {}): Promise<Response> {
  const doFetch = async (): Promise<Response> => {
    const headers: Record<string, string> = { ...(options.headers as any) };
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return fetch(`${API_URL}/api${path}`, { ...options, headers });
  };
  let res = await doFetch();
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (await tryRefresh()) res = await doFetch();
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message = (body as any)?.message ?? `Request failed (${res.status})`;
    const err: any = new Error(Array.isArray(message) ? message.join(', ') : message);
    err.status = res.status; err.body = body; err.code = (body as any)?.code;
    throw err;
  }
  return res;
}

export interface LoginResult {
  accessToken: string;
  refreshToken?: string;
  totpPending: boolean; totpSuspended?: boolean;
  user: { id: string; name: string; companyId: string; branchId: string | null; roles: string[] };
}

/**
 * Where an account lands when it opens the app: SaaS Admin -> the Admin
 * dashboard; an account holding the Dashboard grant (dashboard.view,
 * or Owner '*' without a dashboard.view revoke) -> the Company
 * Dashboard; everyone else -> /home, the landing redirector, which
 * sends them to their first granted page in menu order (owner,
 * 15 Dec 2026: no Modules page; Dashboard is granted separately and
 * company_admin alone no longer implies it).
 */
export function landingPathFor(me: { roles?: string[]; rights?: string[]; revokedRights?: string[] } | null | undefined): string {
  if (!me) return '/home';
  if ((me.roles ?? []).includes('SaaS Admin')) return '/admin';
  const rights = me.rights ?? [];
  const dashboardRevoked = (me.revokedRights ?? []).includes('dashboard.view');
  if (!dashboardRevoked && (rights.includes('*') || rights.includes('dashboard.view'))) return '/company';
  return '/home';
}

export async function login(email: string, password: string, totpCode?: string): Promise<LoginResult> {
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-device-token': getDeviceToken() },
    body: JSON.stringify({ email, password, totpCode }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (body as any)?.message ?? 'Login failed';
    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }
  const result = body as LoginResult;
  if (result.refreshToken) setRefreshToken(result.refreshToken);
  return result;
}
