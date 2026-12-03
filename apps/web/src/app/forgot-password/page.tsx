import type { ReactNode } from 'react';

// Public account-recovery hub. There is no self-service email reset API in
// GoldVault — recovery runs through recovery codes or an admin reset (staff
// by their Company Admin, Owners by the SaaS Admin). This page states those
// exact paths only; it deliberately has no reset form.

function Option({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ borderTop: '1px solid var(--gv-line)', paddingTop: '1rem', marginTop: '1rem' }}>
      <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>{title}</h2>
      {children}
    </section>
  );
}

export default function ForgotPasswordPage() {
  return (
    <div className="gv-center">
      <div className="gv-card gv-auth-card" style={{ width: 'min(36rem, 100%)', maxWidth: '36rem' }}>
        <h1 style={{ marginTop: 0 }}>Account recovery</h1>

        <Option title="Lost your authenticator?">
          <p>
            On the sign-in screen, after your password, choose to enter one of your recovery
            codes instead of the authenticator code. Each code works once.
          </p>
          <p style={{ marginBottom: 0 }}>
            <a href="/login">Back to sign in</a>
          </p>
        </Option>

        <Option title="Staff — forgot your password?">
          <p style={{ marginBottom: 0 }}>
            Your Company Admin can reset it: Staff → Reset password. Ask your admin, then sign
            in with the new password.
          </p>
        </Option>

        <Option title="Company Owner — locked out?">
          <p style={{ marginBottom: 0 }}>
            The GoldVault SaaS Admin can reset an Owner account, clear the authenticator for
            re-enrollment, and revoke all sessions. Contact GoldVault support.
          </p>
        </Option>

        <p className="gv-muted" style={{ borderTop: '1px solid var(--gv-line)', paddingTop: '1rem', marginTop: '1rem' }}>
          For your security, passwords are never sent by email, chat or WhatsApp.
        </p>
        <p style={{ marginBottom: 0 }}>
          <a href="/login">Back to sign in</a>
        </p>
      </div>
    </div>
  );
}
