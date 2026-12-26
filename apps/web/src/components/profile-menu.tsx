'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LockedInput } from '@/components/locked-input';
import { ContactInput } from '@/components/contact-input';
import { contactFieldErrors } from '@/lib/contact';
import QRCode from 'qrcode';
import { api } from '@/lib/api';
import { ACTION_REGISTRY, ConfirmAction, ConfirmDialog, type ActionKey } from './record-actions';
import { RecoveryCodes } from './recovery-codes';

// User identity + profile menu (owner, 15 Dec 2026): the person's
// name and designation sit at the bottom of the side menu; the top
// right of the page carries an elegant profile menu — Name, Edit
// Profile, Reset Password, Reset Authentication, Logout — replacing
// the bare Sign out button. Same menu in all three panels.
//
// API contract (exact, from the API lane):
//   GET  /auth/me            -> existing fields PLUS name,
//        designation, company, branch, phone, email, totpEnrolled
//   GET  /auth/profile       -> same identity shape
//   PATCH /auth/profile      { name, phone }
//   POST /auth/change-password { currentPassword, newPassword,
//        confirmPassword } -> { revokedSessions }
//   POST /auth/totp/reset/start { currentPassword, totpCode? }
//        -> { secret, otpauthUrl, expiresAt } (not active yet)
//   POST /auth/totp/reset/confirm { secret, code } -> { codes }
//        (recovery codes come WITH the confirm response — shown
//        with Copy/Download; /auth/totp/recovery-codes is NOT
//        called afterwards, it would replace them)
//   POST /auth/totp/reset/cancel (abandon a started reset; the old
//        authenticator stays active)

export interface ShellIdentity {
  name: string;
  designation: string;
  /** Package (plan) name printed above the user name at the bottom
   *  of the side menu (owner, 17 Dec 2026). */
  packageName?: string | null;
  /** Assigned counter read-only line ("Counter: …" / "No counter
   *  assigned") for branch staff; null for Owner/SaaS Admin. */
  counterLine?: string | null;
  email?: string | null;
  phone?: string | null;
  totpEnrolled?: boolean; totpSuspended?: boolean;
}

export type ProfileAction = 'edit' | 'password' | 'authenticator' | 'logout';

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`gv-avatar gv-avatar-${size}`} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
}

// Bottom of the side menu: avatar, user name and designation. The
// package name has its own full-width placeholder immediately above
// this footer/person block (owner, 17 Dec 2026), so a long package
// name can wrap readably instead of competing with the avatar for
// width. Pinned below the scrolling nav; rail shows the avatar only
// (the shell tooltip carries package + name + designation); the
// mobile drawer shows the full block. Clicking opens Edit Profile.
export function SidebarIdentity({ identity, collapsed, onOpen, onHover }: {
  identity: ShellIdentity;
  collapsed: boolean;
  onOpen: () => void;
  onHover?: (label: string | null, top?: number) => void;
}) {
  const label = `${identity.packageName ? `${identity.packageName} · ` : ''}${identity.name} — ${identity.designation}`;
  return (
    <button
      type="button"
      className="gv-nav-identity"
      title={label}
      aria-label={`${label}. Edit profile`}
      onClick={onOpen}
      onMouseEnter={(e) => { if (collapsed) onHover?.(label, e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2); }}
      onMouseLeave={() => onHover?.(null)}
      onFocus={(e) => { if (collapsed) onHover?.(label, e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2); }}
      onBlur={() => onHover?.(null)}
    >
      <Avatar name={identity.name} />
      <span className="gv-nav-identity-text">
        <span className="gv-nav-identity-name">{identity.name}</span>
        <span className="gv-nav-identity-role">{identity.designation}</span>
      </span>
    </button>
  );
}

const MENU_ITEMS: { action: ProfileAction; label: string; icon: ActionKey }[] = [
  { action: 'edit', label: 'Edit Profile', icon: 'edit' },
  { action: 'password', label: 'Reset Password', icon: 'resetPassword' },
  { action: 'authenticator', label: 'Reset Authentication', icon: 'resetAuthenticator' },
];

export function ProfileMenu({ identity, companyLine, branchLine, onIdentityChange, onSignOut, requestedAction, onRequestedHandled }: {
  identity: ShellIdentity;
  companyLine: string;
  branchLine: string;
  onIdentityChange: (next: Partial<ShellIdentity>) => void;
  onSignOut: () => void;
  /** Sidebar identity click asks for a flow (Edit Profile). */
  requestedAction: ProfileAction | null;
  onRequestedHandled: () => void;
}) {
  const visibleItems = MENU_ITEMS.filter((i) => !(identity.totpSuspended && i.action === 'authenticator'));
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<ProfileAction | null>(null);
  const [notice, setNotice] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  const openDialog = useCallback((action: ProfileAction) => {
    setOpen(false);
    setNotice('');
    setDialog(action);
  }, []);

  useEffect(() => {
    if (requestedAction) {
      openDialog(requestedAction);
      onRequestedHandled();
    }
  }, [requestedAction, openDialog, onRequestedHandled]);

  // Click/tap outside closes; Escape closes from anywhere (capture,
  // like the notification bell) and focus returns to the button.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(true); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close]);

  const focusItem = (index: number) => {
    const items = itemRefs.current.filter(Boolean) as HTMLButtonElement[];
    if (items.length === 0) return;
    items[(index + items.length) % items.length]?.focus();
  };

  const onButtonKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      const last = e.key === 'ArrowUp';
      requestAnimationFrame(() => focusItem(last ? visibleItems.length : 0));
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      close(true);
    }
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = itemRefs.current.filter(Boolean) as HTMLButtonElement[];
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusItem(idx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusItem(idx - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusItem(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusItem(items.length - 1);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const done = (message: string) => {
    setDialog(null);
    setNotice(message);
    buttonRef.current?.focus();
  };

  return (
    <div className="gv-profile-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="gv-profile-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Profile menu for ${identity.name}, ${identity.designation}`}
        title={`${identity.name} — ${identity.designation}`}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onButtonKey}
      >
        <Avatar name={identity.name} size="sm" />
        <span className="gv-profile-btn-text">
          <span className="gv-profile-btn-name">{identity.name}</span>
          <span className="gv-profile-btn-role">{identity.designation}</span>
        </span>
        <span className={`gv-profile-chevron${open ? ' open' : ''}`} aria-hidden="true" />
      </button>
      {notice && (
        <span className="gv-profile-notice" role="status">
          {notice}
          <button type="button" aria-label="Dismiss" onClick={() => setNotice('')}>×</button>
        </span>
      )}
      {open && (
        <div className="gv-profile-menu" role="menu" aria-label="Profile" onKeyDown={onMenuKey}>
          <div className="gv-profile-head">
            <Avatar name={identity.name} size="lg" />
            <span className="gv-profile-head-text">
              <span className="gv-profile-head-name">{identity.name}</span>
              <span className="gv-profile-head-role">{identity.designation}</span>
              {(companyLine || branchLine) && (
                <span className="gv-profile-head-company">
                  {[companyLine, branchLine].filter(Boolean).join(' — ')}
                </span>
              )}
              {identity.counterLine && (
                <span className="gv-profile-head-company">{identity.counterLine}</span>
              )}
            </span>
          </div>
          <div className="gv-profile-items">
            {visibleItems.map((item, i) => (
              <button
                key={item.action}
                ref={(el) => { itemRefs.current[i] = el; }}
                type="button"
                role="menuitem"
                className="gv-profile-item"
                style={{ ['--gv-action' as any]: ACTION_REGISTRY[item.icon].color }}
                onClick={() => openDialog(item.action)}
              >
                <span className="gv-profile-item-icon">{ACTION_REGISTRY[item.icon].icon}</span>
                {item.label}
              </button>
            ))}
            <div className="gv-profile-sep" role="separator" />
            <button
              ref={(el) => { itemRefs.current[visibleItems.length] = el; }}
              type="button"
              role="menuitem"
              className="gv-profile-item gv-profile-item-logout"
              style={{ ['--gv-action' as any]: ACTION_REGISTRY.closeSession.color }}
              onClick={() => openDialog('logout')}
            >
              <span className="gv-profile-item-icon">{ACTION_REGISTRY.closeSession.icon}</span>
              Logout
            </button>
          </div>
        </div>
      )}
      {dialog === 'edit' && (
        <EditProfileDialog
          identity={identity}
          companyLine={companyLine}
          branchLine={branchLine}
          onClose={() => setDialog(null)}
          onSaved={(next) => { onIdentityChange(next); done('Profile saved ✓'); }}
        />
      )}
      {dialog === 'password' && (
        <ResetPasswordDialog
          onClose={() => setDialog(null)}
          onDone={(msg) => done(msg)}
        />
      )}
      {dialog === 'authenticator' && (
        <ResetAuthenticatorDialog
          identity={identity}
          onClose={() => setDialog(null)}
          onDone={() => done('Authenticator reset ✓')}
        />
      )}
      {dialog === 'logout' && (
        <ConfirmAction
          title="Logout?"
          impact={`${identity.name} (${identity.designation}) will be signed out of GoldVault on this device.`}
          confirmLabel="Logout"
          onConfirm={() => { setDialog(null); onSignOut(); }}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function DialogFoot({ onCancel, primaryLabel, busy, busyLabel }: {
  onCancel: () => void;
  primaryLabel: string;
  busy: boolean;
  busyLabel: string;
}) {
  return (
    <div className="gv-dialog-actions" style={{ marginTop: '0.9rem' }}>
      <button type="button" className="gv-btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      <button type="submit" className="gv-btn gv-profile-primary" data-gv-dialog-primary disabled={busy}>
        {busy ? busyLabel : primaryLabel}
      </button>
    </div>
  );
}

function EditProfileDialog({ identity, companyLine, branchLine, onClose, onSaved }: {
  identity: ShellIdentity;
  companyLine: string;
  branchLine: string;
  onClose: () => void;
  onSaved: (next: Partial<ShellIdentity>) => void;
}) {
  const [name, setName] = useState(identity.name);
  const [phone, setPhone] = useState(identity.phone ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
    if (!name.trim()) { setError('Name is required.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api<any>('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim(), phone: phone.trim() || null }),
      });
      onSaved({
        name: res?.name ?? res?.fullName ?? name.trim(),
        phone: res?.phone ?? (phone.trim() || null),
      });
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog title="Edit Profile" onCancel={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="gv-profile-dialog-head">
          <Avatar name={name || identity.name} size="lg" />
          <span className="gv-profile-head-text">
            <span className="gv-profile-head-name">{identity.name}</span>
            <span className="gv-profile-head-role">{identity.designation}</span>
          </span>
        </div>
        <div className="gv-field">
          <label htmlFor="gv-profile-name">Name</label>
          <input id="gv-profile-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
        </div>
        <div className="gv-field">
          <label htmlFor="gv-profile-phone">Phone</label>
          <ContactInput kind="phone" label="Phone" id="gv-profile-phone" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
        </div>
        <dl className="gv-profile-readonly">
          {identity.email && (<><dt>Email</dt><dd>{identity.email}</dd></>)}
          <dt>Designation</dt><dd>{identity.designation}</dd>
          {companyLine && (<><dt>Company</dt><dd>{companyLine}</dd></>)}
          {branchLine && (<><dt>Branch</dt><dd>{branchLine}</dd></>)}
          {identity.counterLine && (<><dt>Counter</dt><dd>{identity.counterLine.replace(/^Counter: /, '')}</dd></>)}
        </dl>
        {error && <p className="gv-error" role="alert">{error}</p>}
        <DialogFoot onCancel={onClose} primaryLabel="Save profile" busy={busy} busyLabel="Saving…" />
      </form>
    </ConfirmDialog>
  );
}

function ResetPasswordDialog({ onClose, onDone }: {
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < 8) { setError('New password must be at least 8 characters.'); return; }
    if (next !== confirm) { setError('New password and confirmation do not match.'); return; }
    if (next === current) { setError('New password must be different from the current password.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api<any>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: current, newPassword: next, confirmPassword: confirm }),
      });
      const revoked = typeof res?.revokedSessions === 'number' ? res.revokedSessions : null;
      onDone(revoked && revoked > 0
        ? `Password changed ✓ — ${revoked} other session${revoked === 1 ? '' : 's'} signed out`
        : 'Password changed ✓ — other sessions signed out');
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog title="Reset Password" onCancel={onClose}>
      <form onSubmit={submit} noValidate>
        <div className="gv-field">
          <label htmlFor="gv-pw-current">Current password</label>
          <input id="gv-pw-current" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </div>
        <div className="gv-field">
          <label htmlFor="gv-pw-new">New password (at least 8 characters)</label>
          <input id="gv-pw-new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
        </div>
        <div className="gv-field">
          <label htmlFor="gv-pw-confirm">Confirm new password</label>
          <input id="gv-pw-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        </div>
        <p className="gv-muted" style={{ margin: '0.25rem 0 0' }}>Other signed-in sessions will be signed out.</p>
        {error && <p className="gv-error" role="alert">{error}</p>}
        <DialogFoot onCancel={onClose} primaryLabel="Change password" busy={busy} busyLabel="Changing…" />
      </form>
    </ConfirmDialog>
  );
}

function ResetAuthenticatorDialog({ identity, onClose, onDone }: {
  identity: ShellIdentity;
  onClose: () => void;
  onDone: () => void;
}) {
  // verify -> scan (new secret, old still active) -> codes -> done.
  // Cancelling before confirm leaves the old authenticator intact.
  const [step, setStep] = useState<'verify' | 'scan' | 'codes'>('verify');
  const [password, setPassword] = useState('');
  const [currentCode, setCurrentCode] = useState('');
  const [secret, setSecret] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [newCode, setNewCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ secret: string; otpauthUrl: string; expiresAt?: string }>('/auth/totp/reset/start', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: password,
          ...(currentCode.trim() ? { totpCode: currentCode.trim() } : {}),
        }),
      });
      setSecret(res.secret);
      setExpiresAt(res.expiresAt ?? '');
      // QR generated locally — the secret never leaves this page.
      setQrDataUrl(await QRCode.toDataURL(res.otpauthUrl, { width: 220, margin: 2 }));
      setStep('scan');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api<{ codes?: string[] }>('/auth/totp/reset/confirm', {
        method: 'POST',
        body: JSON.stringify({ secret, code: newCode.trim() }),
      });
      // Recovery codes arrive with the confirm response; they are
      // shown with Copy/Download and never regenerated here.
      setCodes(res.codes ?? []);
      setStep('codes');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // Closing after a reset was started cancels it server-side; the
  // old authenticator stays active. Best-effort — the pending secret
  // also expires on its own.
  const close = () => {
    if (step === 'scan') {
      api('/auth/totp/reset/cancel', { method: 'POST', body: '{}' }).catch(() => undefined);
    }
    onClose();
  };

  return (
    <ConfirmDialog title="Reset Authentication" onCancel={close}>
      {step === 'verify' && (
        <form onSubmit={verify} noValidate>
          <p className="gv-muted" style={{ marginTop: 0 }}>
            {identity.name} — confirm it is you. Your current authenticator keeps working until the new one is confirmed.
          </p>
          <div className="gv-field">
            <label htmlFor="gv-auth-password">Current password</label>
            <input id="gv-auth-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </div>
          {identity.totpEnrolled !== false && (
            <div className="gv-field">
              <label htmlFor="gv-auth-current-code">Current authenticator code</label>
              <input id="gv-auth-current-code" value={currentCode} onChange={(e) => setCurrentCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" />
            </div>
          )}
          {error && <p className="gv-error" role="alert">{error}</p>}
          <DialogFoot onCancel={close} primaryLabel="Continue" busy={busy} busyLabel="Checking…" />
        </form>
      )}
      {step === 'scan' && (
        <form onSubmit={confirm} noValidate>
          <p className="gv-muted" style={{ marginTop: 0 }}>Scan with your authenticator app, then enter the 6-digit code.</p>
          {qrDataUrl ? (
            <div style={{ textAlign: 'center', margin: '0.5rem 0 1rem' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrDataUrl} alt="Scan this QR code with your authenticator app" width={220} height={220} style={{ maxWidth: '100%', height: 'auto' }} />
            </div>
          ) : (
            <p className="gv-muted">Preparing your QR code…</p>
          )}
          <div className="gv-field">
            <label htmlFor="gv-auth-secret">Can&apos;t scan? Enter this secret key manually in the app</label>
            <LockedInput id="gv-auth-secret" value={secret} onFocus={(e) => e.target.select()} />
          </div>
          <div className="gv-field">
            <label htmlFor="gv-auth-new-code">New authenticator code</label>
            <input id="gv-auth-new-code" value={newCode} onChange={(e) => setNewCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" required />
          </div>
          {error && <p className="gv-error" role="alert">{error}</p>}
          {expiresAt && (
            <p className="gv-muted" style={{ margin: '0.25rem 0 0' }}>
              This setup code expires at {new Date(expiresAt).toLocaleTimeString()}.
            </p>
          )}
          <DialogFoot onCancel={close} primaryLabel="Confirm new authenticator" busy={busy} busyLabel="Confirming…" />
        </form>
      )}
      {step === 'codes' && (
        <div>
          <p className="gv-ok" style={{ marginTop: 0, fontWeight: 600 }}>New authenticator confirmed ✓ — the old one no longer works.</p>
          <RecoveryCodes initialCodes={codes} onDone={onDone} skipLabel="Skip for now — finish" />
        </div>
      )}
    </ConfirmDialog>
  );
}
