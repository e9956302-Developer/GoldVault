'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, getToken, setToken } from '@/lib/api';

// TOTP enrollment gate (spec section 16): SaaS admin and owner/manager roles
// must enroll an authenticator before reaching any other screen. The API
// enforces this server-side; this page is only the enrollment surface.
export default function TotpPage() {
  const router = useRouter();
  const [secret, setSecret] = useState('');
  const [otpauthUrl, setOtpauthUrl] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    api<{ secret: string; otpauthUrl: string }>('/auth/totp/enroll', { method: 'POST', body: '{}' })
      .then((r) => {
        setSecret(r.secret);
        setOtpauthUrl(r.otpauthUrl);
      })
      .catch((err) => setError(err.message));
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/totp/confirm', { method: 'POST', body: JSON.stringify({ secret, code }) });
      setToken(null); // enrollment complete — sign in again, now with TOTP
      router.replace('/login');
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="gv-center">
      <form className="gv-card gv-auth-card" onSubmit={submit}>
        <h1 style={{ marginTop: 0 }}>Set up authenticator</h1>
        <p className="gv-muted">
          Your role requires two-factor authentication. Add this account to your authenticator app
          (Google Authenticator, Microsoft Authenticator, or similar), then enter the 6-digit code to confirm.
        </p>
        <div className="gv-field">
          <label>Secret key (enter manually in the app)</label>
          <input readOnly value={secret} onFocus={(e) => e.target.select()} />
        </div>
        <div className="gv-field">
          <label htmlFor="code">Authenticator code</label>
          <input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
        </div>
        {error && <p className="gv-error">{error}</p>}
        <button className="gv-btn" type="submit" disabled={busy || !secret}>{busy ? 'Confirming…' : 'Confirm enrollment'}</button>
        <p className="gv-muted" style={{ fontSize: '0.85rem' }}>Setup link: {otpauthUrl}</p>
      </form>
    </div>
  );
}
