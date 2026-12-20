'use client';
import { useEffect, useRef, useState } from 'react';
import { ContactInput } from '@/components/contact-input';
import { contactFieldErrors } from '@/lib/contact';
import { useRouter } from 'next/navigation';
import { api, landingPathFor, login, setToken } from '@/lib/api';
import { ModeToggle } from '@/components/mode-toggle';
import { VaultWheel, WaitOverlay } from '@/components/vault-wheel';
import { formEnterChain } from '@/components/use-page-shortcuts';
import { FirstErrorFocusHost } from '@/components/save-confirm';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const verifyRef = useRef<HTMLButtonElement>(null);

  // The authenticator step is a pop-up (owner request, 3 Dec 2026): when it
  // opens, focus lands straight in the code box so the code can be typed or
  // pasted without another click.
  useEffect(() => {
    if (needsTotp) codeRef.current?.focus();
  }, [needsTotp]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
    setBusy(true);
    setError('');
    try {
      const result = await login(email, password, needsTotp ? totpCode : undefined);
      setToken(result.accessToken);
      if (result.totpPending) { router.replace('/totp'); return; }
      // Land each account type on its own first page: SaaS Admin -> Admin
      // dashboard, Dashboard grant -> Company Dashboard, else /home
      // redirects to the first granted page in menu order.
      try {
        const me = await api<{ roles?: string[]; rights?: string[]; revokedRights?: string[] }>('/auth/me');
        router.replace(landingPathFor(me));
      } catch {
        router.replace('/home');
      }
    } catch (err: any) {
      if (!needsTotp && /TOTP code required/i.test(err.message)) {
        setNeedsTotp(true);
      } else {
        // Wrong/expired code: stay in the pop-up, clear the box for a retry.
        if (needsTotp) setTotpCode('');
        setError(err.message);
      }
      setBusy(false);
    }
  }

  function backToCredentials() {
    setNeedsTotp(false);
    setTotpCode('');
    setError('');
  }

  return (
    <div className="gv-auth-split">
      {busy && <WaitOverlay label={needsTotp ? 'Verifying…' : 'Signing in…'} />}
      {/* Vault-room brand image (owner, 15 Dec 2026): decorative
          artwork beside the sign-in card; stacked hero on mobile. */}
      <div className="gv-auth-visual">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/login-vault.webp"
          srcSet="/brand/login-vault-960.webp 960w, /brand/login-vault.webp 1344w"
          sizes="(max-width: 56rem) 100vw, 55vw"
          alt="GoldVault vault room with gold bars"
          width={1344}
          height={756}
        />
        <span className="gv-auth-visual-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/icon-192.webp" alt="" width={192} height={192} />
          <span className="gv-brand-text">
            <span>GoldVault</span>
            <span className="gv-tagline">Every gram. Every rupee. Accounted.</span>
          </span>
        </span>
      </div>
      <div className="gv-auth-pane">
        <span className="gv-auth-mode-corner"><ModeToggle /></span>
      <form className="gv-card gv-auth-card" onSubmit={submit} onKeyDown={formEnterChain} noValidate>
        <FirstErrorFocusHost />
        <div className="gv-auth-brandline">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/icon-192.webp" alt="" width={192} height={192} />
          <span className="gv-brand-text">
            <h1>GoldVault</h1>
            <span className="gv-tagline">Every gram. Every rupee. Accounted.</span>
          </span>
        </div>
        <div className="gv-field">
          <label htmlFor="email">Email</label>
          <ContactInput kind="email" label="Email" id="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="gv-field">
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {!needsTotp && error && <p className="gv-error">{error}</p>}
        {/* While the authenticator pop-up is open this button is not rendered
            at all: a disabled first submit button blocks the form's implicit
            submission, which is what made Enter in the code box a no-op. */}
        {!needsTotp && (
          <button className="gv-btn" type="submit" disabled={busy}>{busy ? <><VaultWheel size="sm" /> Signing in…</> : 'Sign in'}</button>
        )}
        <p style={{ textAlign: 'center', margin: '0.75rem 0 0' }}>
          <a href="/forgot-password">Forgot password?</a>
        </p>

        {needsTotp && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Authenticator code"
            style={{
              position: 'fixed', inset: 0, zIndex: 50,
              background: 'rgba(15, 15, 20, 0.55)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: '1rem',
            }}
            onClick={(e) => { if (e.target === e.currentTarget) backToCredentials(); }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); backToCredentials(); return; }
              if (e.key !== 'Tab') return;
              const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])'));
              if (items.length === 0) return;
              const idx = items.indexOf(document.activeElement as HTMLElement);
              if (idx < 0 || (e.shiftKey && idx === 0)) { e.preventDefault(); items[items.length - 1].focus(); }
              else if (!e.shiftKey && idx === items.length - 1) { e.preventDefault(); items[0].focus(); }
            }}
          >
            <div className="gv-card" style={{ width: 'min(24rem, 100%)', padding: '1.5rem' }}>
              <h2 style={{ marginTop: 0, marginBottom: '0.25rem' }}>Authenticator code</h2>
              <div className="gv-field">
                <label htmlFor="totp">Code</label>
                <input
                  id="totp"
                  ref={codeRef}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  placeholder="123456"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter in the code box = clicking "Verify & sign in"
                    // (owner rule). Explicit, so it works regardless of the
                    // form's implicit-submission state.
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      verifyRef.current?.click();
                    }
                  }}
                  required={needsTotp}
                  style={{ fontSize: '1.35rem', letterSpacing: '0.35em', textAlign: 'center' }}
                />
              </div>
              <p className="gv-muted" style={{ fontSize: '0.85rem' }}>
                Lost your phone? Use a recovery code instead.
              </p>
              {error && <p className="gv-error">{error}</p>}
              <button ref={verifyRef} className="gv-btn" type="submit" disabled={busy}>{busy ? <><VaultWheel size="sm" /> Verifying…</> : 'Verify & sign in'}</button>
              <button
                className="gv-btn-secondary"
                type="button"
                disabled={busy}
                onClick={backToCredentials}
                style={{ width: '100%', marginTop: '0.5rem' }}
              >
                Back
              </button>
            </div>
          </div>
        )}
      </form>
      </div>
    </div>
  );
}
