// Company colour themes (owner request, 2026-12-04). The Company Admin
// picks one of five; it is stored on the company (companies.theme_key) and
// the shell applies it via data-gv-theme on <html> — globals.css carries a
// token-override block per theme. Classic Gold is the default (:root).
export const GV_THEMES = [
  { key: 'gold', name: 'Classic Gold', accent: '#8a6d1f', bg: '#f8f7f4', surface: '#ffffff' },
  { key: 'emerald', name: 'Emerald', accent: '#1e7d4f', bg: '#f3f7f3', surface: '#ffffff' },
  { key: 'royal', name: 'Royal Blue', accent: '#2456a6', bg: '#f3f6fa', surface: '#ffffff' },
  { key: 'burgundy', name: 'Burgundy', accent: '#8e2f45', bg: '#faf4f4', surface: '#ffffff' },
  { key: 'midnight', name: 'Midnight', accent: '#d4af37', bg: '#14171c', surface: '#1e222b' },
] as const;

export function applyGvTheme(key: string | null | undefined) {
  const valid = GV_THEMES.some((t) => t.key === key);
  const k = valid ? (key as string) : 'gold';
  if (k === 'gold') document.documentElement.removeAttribute('data-gv-theme');
  else document.documentElement.setAttribute('data-gv-theme', k);
  try { localStorage.setItem('gv-theme', k); } catch { /* private mode */ }
}

// Light / Dark modes (owner, 16 Dec 2026): Light is the current
// design; Dark is the login-page vault-navy + gold scheme. Applied
// via data-gv-mode on <html> (globals.css token blocks); saved per
// account on the server (employees.ui_mode, returned by /auth/me)
// and in localStorage so the login screen and first paint match.
export type GvMode = 'light' | 'dark';
export const GV_MODE_KEY = 'gv-mode';
export const GV_MODE_EVENT = 'gv-mode-change';

export function storedGvMode(): GvMode {
  try {
    return localStorage.getItem(GV_MODE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function currentGvMode(): GvMode {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-gv-mode');
    if (attr === 'dark' || attr === 'light') return attr;
  }
  return storedGvMode();
}

export function applyGvMode(mode: string | null | undefined): GvMode {
  const m: GvMode = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-gv-mode', m);
  try { localStorage.setItem(GV_MODE_KEY, m); } catch { /* private mode */ }
  try { window.dispatchEvent(new CustomEvent(GV_MODE_EVENT, { detail: m })); } catch { /* ignore */ }
  return m;
}
