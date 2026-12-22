'use client';
// Light / Dark mode toggle (owner, 16 Dec 2026; one-button switch
// with slide animation, 22 Dec 2026): Light = current design,
// Dark = login-page vault navy + gold. Used in the shell top bar,
// always visible (saved per account via PATCH /auth/profile
// { uiMode }), and on the login page (localStorage only until
// sign-in). Clicking anywhere on the button switches to the other
// state; the accent thumb slides between Light and Dark.
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { applyGvMode, currentGvMode, GV_MODE_EVENT, type GvMode } from '@/lib/theme';

const sun = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
const moon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
  </svg>
);

export function ModeToggle({ saveToAccount = false }: { saveToAccount?: boolean }) {
  const [mode, setMode] = useState<GvMode>('light');

  useEffect(() => {
    setMode(currentGvMode());
    const onChange = (e: Event) => setMode((e as CustomEvent<GvMode>).detail);
    window.addEventListener(GV_MODE_EVENT, onChange);
    return () => window.removeEventListener(GV_MODE_EVENT, onChange);
  }, []);

  const toggle = () => {
    const next: GvMode = mode === 'dark' ? 'light' : 'dark';
    applyGvMode(next);
    setMode(next);
    if (saveToAccount) {
      // Per-account persistence; local choice already applied, a
      // failed save only means the next device starts from the
      // last server-saved mode.
      api('/auth/profile', { method: 'PATCH', body: JSON.stringify({ uiMode: next }) })
        .catch(() => undefined);
    }
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={mode === 'dark'}
      aria-label={mode === 'dark' ? 'Dark mode on — switch to light mode' : 'Light mode on — switch to dark mode'}
      title={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      className="gv-mode-toggle"
      data-mode={mode}
      onClick={toggle}
    >
      <span className="gv-mode-toggle-thumb" aria-hidden="true" />
      <span className="gv-mode-toggle-option" data-active={mode === 'light'} aria-hidden="true">
        {sun} <span className="gv-mode-toggle-label">Light</span>
      </span>
      <span className="gv-mode-toggle-option" data-active={mode === 'dark'} aria-hidden="true">
        {moon} <span className="gv-mode-toggle-label">Dark</span>
      </span>
    </button>
  );
}
