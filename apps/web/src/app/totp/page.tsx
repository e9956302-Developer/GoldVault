'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { api, getToken, setToken } from '@/lib/api';

// TOTP enrollment gate (spec section 16): SaaS admin and owner/manager roles
// must enroll an authenticator before reaching any other screen. The API
// enforces this server-side; this page is only the enrollment surface.

/** Recovery codes (SB5): generate 10 single-use codes, shown exactly once.
 *  Generating again replaces every unused code. */
function RecoveryCodes({ onDone }: { onDone?: () => void }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function generate() {
    setBusy(true);
    setError('');
    try {
      const res = await api<{ codes: string[] }>('/auth/totp/recovery-codes', { method: 'POST', body: '{}' });
      setCodes(res.codes);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="gv-muted">
        Recovery codes sign you in once each if you lose your phone or authenticator app.
        Generate a set and store it somewhere safe — the codes are shown only once, and
        generating a new set replaces the old one.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {!codes && (
        <button className="gv-btn-secondary" type="button" onClick={generate} disabled={busy}>
          {busy ? 'Generating…' : 'Generate recovery codes'}
        </button>
      )}
      {codes && (
        <>
          <ul style={{ columns: 2, fontFamily: 'monospace', fontSize: '1.05rem', lineHeight: 1.9, margin: '0.5rem 0', paddingLeft: '1.25rem' }}>
            {codes.map((c) => <li key={c}>{c}</li>)}
          </ul>
          {onDone && <button className="gv-btn" type="button" onClick={onDone}>I&apos;ve saved them — continue</button>}
        </>
      )}
    </div>
  );
}

export default function TotpPage() {
  const router = useRouter();
  const [secret, setSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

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
      setConfirmed(true); // offer recovery codes before the fresh sign-in
      setBusy(false);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  function finish() {
    setToken(null); // enrollment complete — sign in again, now with TOTP
    router.replace('/login');
  }

  if (confirmed) {
    return (
      <div className="gv-center">
        <div className="gv-card gv-auth-card">
          <h1 style={{ marginTop: 0 }}>Authenticator set up ✓</h1>
          <RecoveryCodes onDone={finish} />
          <p style={{ marginTop: '1rem' }}>
            <button className="gv-btn-secondary" type="button" onClick={finish}>Skip for now — continue to sign in</button>
          </p>
        </div>
      </div>
    );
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
      <div className="gv-card gv-auth-card" style={{ marginTop: '1rem' }}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Recovery codes</h2>
        <RecoveryCodes />
      </div>
    </div>
  );
}
