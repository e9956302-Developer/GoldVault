'use client';
import { useState } from 'react';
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
        setError(err.message);
      }
      setBusy(false);
    }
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
        {needsTotp && (
          <div className="gv-field">
            <label htmlFor="totp">Authenticator code — or a recovery code if you lost your phone</label>
            <input id="totp" autoComplete="one-time-code" value={totpCode} onChange={(e) => setTotpCode(e.target.value)} required />
          </div>
        )}
        {error && <p className="gv-error">{error}</p>}
        <button className="gv-btn" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
