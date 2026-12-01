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
  else localStorage.removeItem('gv-token');
}

export async function api<T = any>(path: string, options: RequestInit & { auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(options.headers as any) };
  if (options.auth !== false) {
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(`${API_URL}/api${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = (body as any)?.message ?? `Request failed (${res.status})`;
    throw new Error(Array.isArray(message) ? message.join(', ') : message);
  }
  return body as T;
}

export interface LoginResult {
  accessToken: string;
  totpPending: boolean;
  user: { id: string; name: string; companyId: string; branchId: string | null; roles: string[] };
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
  return body as LoginResult;
}
