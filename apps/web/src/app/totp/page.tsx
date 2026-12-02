'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { api, getToken, setToken } from '@/lib/api';

// TOTP enrollment gate (spec section 16): SaaS admin and owner/manager roles
// must enroll an authenticator before reaching any other screen. The API
// enforces this server-side; this page is only the enrollment surface.
export default function TotpPage() {
  const router = useRouter();
  const [secret, setSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    api<{ secret: string; otpauthUrl: string }>('/auth/totp/enroll', { method: 'POST', body: '{}' })
      .then(async (r) => {
        setSecret(r.secret);
        // The QR is generated locally in the browser from the otpauth URL —
        // the secret never leaves this page (no external QR service).
        setQrDataUrl(await QRCode.toDataURL(r.otpauthUrl, { width: 240, margin: 2 }));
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
          Your role requires two-factor authentication. Open Google Authenticator (or Microsoft
          Authenticator) on your phone, tap +, choose &quot;Scan a QR code&quot; and scan this code.
          Then enter the 6-digit code the app shows to confirm.
        </p>
        {qrDataUrl ? (
          <div style={{ textAlign: 'center', margin: '0.5rem 0 1rem' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrDataUrl} alt="Scan this QR code with your authenticator app" width={240} height={240} style={{ maxWidth: '100%', height: 'auto' }} />
          </div>
        ) : (
          <p className="gv-muted">Preparing your QR code…</p>
        )}
        <div className="gv-field">
          <label>Can&apos;t scan? Enter this secret key manually in the app</label>
          <input readOnly value={secret} onFocus={(e) => e.target.select()} />
        </div>
        <div className="gv-field">
          <label htmlFor="code">Authenticator code</label>
          <input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
        </div>
        {error && <p className="gv-error">{error}</p>}
        <button className="gv-btn" type="submit" disabled={busy || !secret}>{busy ? 'Confirming…' : 'Confirm enrollment'}</button>
      </form>
    </div>
  );
}
