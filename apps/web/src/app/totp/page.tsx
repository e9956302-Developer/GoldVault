'use client';
import { useEffect, useState } from 'react';
import { LockedInput } from '@/components/locked-input';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { api, getToken, landingPathFor, setToken } from '@/lib/api';
import { RecoveryCodes } from '@/components/recovery-codes';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { formEnterChain } from '@/components/use-page-shortcuts';
import { FirstErrorFocusHost } from '@/components/save-confirm';

// TOTP enrollment gate (spec section 16): SaaS admin and owner/manager roles
// must enroll an authenticator before reaching any other screen. The API
// enforces this server-side; this page is only the enrollment surface.
// Recovery codes come from the shared component (Copy + Download file).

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
    // Authenticator suspended (owner, 22/24 Dec 2026): no setup gate for
    // anyone, SaaS Admin included — a direct /totp visit goes to the
    // account's landing page instead of showing enrollment.
    api<{ totpSuspended?: boolean; roles?: string[]; rights?: string[]; revokedRights?: string[] }>('/auth/me')
      .then((me) => {
        if (me.totpSuspended) { router.replace(landingPathFor(me)); return null; }
        return api<{ secret: string; otpauthUrl: string }>('/auth/totp/enroll', { method: 'POST', body: '{}' });
      })
      .then(async (r) => {
        if (!r) return;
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="gv-auth-hero" src="/brand/login-vault-960.webp" alt="GoldVault vault room with gold bars" width={960} height={540} />
          <h1 style={{ marginTop: 0 }}>Authenticator set up ✓</h1>
          <RecoveryCodes onDone={finish} skipLabel="Skip for now — continue to sign in" />
        </div>
      </div>
    );
  }

  return (
    <div className="gv-center">
      <form noValidate className="gv-card gv-auth-card" onSubmit={submit} onKeyDown={formEnterChain}>
        <FirstErrorFocusHost />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="gv-auth-hero" src="/brand/login-vault-960.webp" alt="GoldVault vault room with gold bars" width={960} height={540} />
        <h1 style={{ marginTop: 0 }}>Set up authenticator</h1>
        <p className="gv-muted">
          Scan with your authenticator app, then enter the 6-digit code.
        </p>
        {qrDataUrl ? (
          <div style={{ textAlign: 'center', margin: '0.5rem 0 1rem' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrDataUrl} alt="Scan this QR code with your authenticator app" width={240} height={240} style={{ maxWidth: '100%', height: 'auto' }} />
          </div>
        ) : (
          <WaitState size="md" label="Preparing your QR code…" />
        )}
        <div className="gv-field">
          <label>Can&apos;t scan? Enter this secret key manually in the app</label>
          <LockedInput value={secret} onFocus={(e) => e.target.select()} />
        </div>
        <div className="gv-field">
          <label htmlFor="code">Authenticator code</label>
          <input id="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
        </div>
        {error && <p className="gv-error">{error}</p>}
        <button className="gv-btn" type="submit" disabled={busy || !secret}>{busy ? <><VaultWheel size="sm" /> Confirming…</> : 'Confirm enrollment'}</button>
      </form>
      <div className="gv-card gv-auth-card" style={{ marginTop: '1rem' }}>
        <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Recovery codes</h2>
        <RecoveryCodes />
      </div>
    </div>
  );
}
