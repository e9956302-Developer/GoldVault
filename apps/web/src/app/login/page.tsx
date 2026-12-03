'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { login, setToken } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  // The authenticator step is a pop-up (owner request, 3 Dec 2026): when it
  // opens, focus lands straight in the code box so the code can be typed or
  // pasted without another click.
  useEffect(() => {
    if (needsTotp) codeRef.current?.focus();
  }, [needsTotp]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await login(email, password, needsTotp ? totpCode : undefined);
      setToken(result.accessToken);
      router.replace(result.totpPending ? '/totp' : '/');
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
    <div className="gv-center">
      <form className="gv-card gv-auth-card" onSubmit={submit}>
        <h1 style={{ marginTop: 0 }}>GoldVault</h1>
        <p className="gv-muted">Sign in to your company account.</p>
        <div className="gv-field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="gv-field">
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {!needsTotp && error && <p className="gv-error">{error}</p>}
        <button className="gv-btn" type="submit" disabled={busy || needsTotp}>{busy && !needsTotp ? 'Signing in…' : 'Sign in'}</button>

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
          >
            <div className="gv-card" style={{ width: 'min(24rem, 100%)', padding: '1.5rem' }}>
              <h2 style={{ marginTop: 0, marginBottom: '0.25rem' }}>Authenticator code</h2>
              <p className="gv-muted" style={{ marginTop: 0 }}>
                Your password checks out. Enter the 6-digit code from your
                authenticator app to finish signing in.
              </p>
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
                  required={needsTotp}
                  style={{ fontSize: '1.35rem', letterSpacing: '0.35em', textAlign: 'center' }}
                />
              </div>
              <p className="gv-muted" style={{ fontSize: '0.85rem' }}>
                Lost your phone? A recovery code works here too — type it
                instead of the 6-digit code.
              </p>
              {error && <p className="gv-error">{error}</p>}
              <button className="gv-btn" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify & sign in'}</button>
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
  );
}
