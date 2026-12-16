'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { useEffect, useRef, useState } from 'react';
import { api, apiRaw } from '@/lib/api';
import { GV_THEMES, applyGvTheme } from '@/lib/theme';
import { CompanyLogoMark } from '@/components/company-logo';
import { ConfirmAction } from '@/components/record-actions';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Company Profile & Branding. Theme and company icon are the company's
// own to change (owner, 15 Dec 2026): the icon shows on top of the side
// menu before the company name, with an empty placeholder place until
// one is added. The remaining branding values are edited by the
// GoldVault operator from the SaaS Admin side, so they stay read-only
// here with a live preview.
//
// Company icon contract (API lane, same plan):
//   GET    /company/profile -> company.logo_attachment_id,
//                              company.logo_url ('/company/logo'|null),
//                              canManageLogo (falls back to canSetTheme)
//   GET    /company/logo    bearer -> image blob (404 when none)
//   POST   /company/logo    multipart "file", PNG/JPEG/WebP, max 2 MB,
//                           Owner / company_admin.manage only
//   DELETE /company/logo    optional reason

interface Company {
  id: string; name: string; status: string; code: string | null;
  software_name: string | null; tagline: string | null; receipt_footer: string | null;
  cnic_threshold: string | null; sales_discount_limit_percent: string | null;
  workshop_wastage_method: string | null; workshop_wastage_rate: string | null;
  logo_attachment_id?: string | null; logo_url?: string | null;
}
interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface Profile { company: (Company & { theme_key?: string | null }) | null; branches: Branch[]; canSetTheme?: boolean; canManageLogo?: boolean }

const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  blocked: 'Suspended by the GoldVault operator',
  closed: 'Closed',
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <tr>
      <td className="gv-muted" style={{ width: '14rem' }}>{label}</td>
      <td>{children}</td>
    </tr>
  );
}

export default function BrandingPage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [themeBusy, setThemeBusy] = useState('');
  const [themeMsg, setThemeMsg] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoMsg, setLogoMsg] = useState('');
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [confirmRemoveLogo, setConfirmRemoveLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const MAX_LOGO_BYTES = 2 * 1024 * 1024;
  async function uploadLogo(file: File) {
    setLogoMsg(''); setError('');
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setError('Company icon must be a PNG, JPG or WebP image.');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setError(`Company icon is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is 2 MB.`);
      return;
    }
    const preview = URL.createObjectURL(file);
    setLogoPreview(preview);
    setLogoBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRaw('/company/logo', { method: 'POST', body: fd });
      const body = await res.json().catch(() => ({}));
      setProfile((p) => (p && p.company ? {
        ...p,
        company: {
          ...p.company,
          logo_attachment_id: body.logo_attachment_id ?? body.company?.logo_attachment_id ?? p.company.logo_attachment_id ?? null,
          logo_url: body.logo_url ?? body.company?.logo_url ?? null,
        },
      } : p));
      // Re-read the profile so the saved icon (not just the local
      // preview) is what shows here and on the menu at next load.
      try { setProfile(await api<Profile>('/company/profile')); } catch { /* preview stays */ }
      setLogoMsg('Company icon saved — it shows on top of the menu before the company name.');
    } catch (err: any) {
      setError(err.message);
      setLogoPreview(null);
    } finally {
      setLogoBusy(false);
      URL.revokeObjectURL(preview);
      setLogoPreview(null);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  }

  async function removeLogo() {
    setLogoBusy(true); setLogoMsg(''); setError('');
    try {
      await api('/company/logo', { method: 'DELETE', body: JSON.stringify({}) });
      setProfile((p) => (p && p.company
        ? { ...p, company: { ...p.company, logo_attachment_id: null, logo_url: null } }
        : p));
      try { setProfile(await api<Profile>('/company/profile')); } catch { /* local state already cleared */ }
      setLogoMsg('Company icon removed — the empty place shows on top of the menu.');
    } catch (err: any) { setError(err.message); }
    setLogoBusy(false);
    setConfirmRemoveLogo(false);
  }

  async function chooseTheme(key: string) {
    setThemeBusy(key); setThemeMsg(''); setError('');
    try {
      await api('/company/theme', { method: 'PATCH', body: JSON.stringify({ themeKey: key }) });
      applyGvTheme(key);
      setProfile((p) => (p && p.company ? { ...p, company: { ...p.company, theme_key: key } } : p));
      setThemeMsg('Theme saved — it applies to everyone in your company at their next sign-in, and stays until changed.');
    } catch (err: any) { setError(err.message); }
    setThemeBusy('');
  }

  useEffect(() => {
    (async () => {
      try { setProfile(await api<Profile>('/company/profile')); }
      catch (err: any) { setError(err.message); }
    })();
  }, []);

  const c = profile?.company;
  const softwareName = c?.software_name?.trim() ? c.software_name : 'GoldVault';
  const canManageLogo = profile?.canManageLogo ?? profile?.canSetTheme ?? false;
  const hasLogo = !!(c?.logo_attachment_id || c?.logo_url);

  return (
    <div>
      <ShortcutGuide variant="view" />
      {error && <p className="gv-error">{error}</p>}
      {!profile && !error && <WaitState size="md" />}

      {c && (
        <>
          <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
            <h3 style={{ marginTop: 0 }}>Company icon</h3>
            {logoMsg && <p className="gv-ok" role="status">{logoMsg}</p>}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
              {logoPreview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="gv-company-logo" style={{ width: '3.4rem', height: '3.4rem' }} src={logoPreview} alt={`${c.name} logo preview`} />
              ) : (
                <CompanyLogoMark company={c} companyName={c.name} className="gv-company-logo-lg" />
              )}
              <span style={{ minWidth: 0 }}>
                <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {c.name}{c.code ? ` [${c.code}]` : ''}
                </strong>
                <span className="gv-muted">{hasLogo ? 'Icon added' : 'No icon added — empty place shows on the menu'}</span>
              </span>
              <span style={{ flex: 1 }} />
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Choose company icon image"
                style={{ display: 'none' }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadLogo(f); }}
              />
              <button
                type="button"
                className="gv-btn"
                style={{ width: 'auto' }}
                disabled={!canManageLogo || logoBusy}
                onClick={() => logoInputRef.current?.click()}
              >
                {logoBusy ? <><VaultWheel size="sm" /> Saving…</> : hasLogo ? 'Change icon' : 'Add icon'}
              </button>
              {hasLogo && (
                <button
                  type="button"
                  className="gv-btn-secondary"
                  disabled={!canManageLogo || logoBusy}
                  onClick={() => setConfirmRemoveLogo(true)}
                >
                  Remove icon
                </button>
              )}
            </div>
            {!canManageLogo && <p className="gv-muted" style={{ marginBottom: 0 }}>Only a company admin can change the company icon.</p>}
          </div>

          <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
            <h3 style={{ marginTop: 0 }}>Website theme</h3>
            {themeMsg && <p className="gv-ok" role="status">{themeMsg}</p>}
            <div className="gv-form-grid-3" role="radiogroup" aria-label="Website theme">
              {GV_THEMES.map((t) => {
                const selected = (c.theme_key ?? 'gold') === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!profile?.canSetTheme || themeBusy !== ''}
                    onClick={() => chooseTheme(t.key)}
                    className="gv-card"
                    style={{
                      padding: '0.7rem', textAlign: 'left', cursor: profile?.canSetTheme ? 'pointer' : 'default',
                      border: selected ? '2px solid var(--gv-accent)' : undefined,
                      background: t.surface,
                    }}
                  >
                    <span style={{ display: 'flex', gap: '0.35rem', marginBottom: '0.5rem' }}>
                      <span style={{ width: '1.1rem', height: '1.1rem', borderRadius: '50%', background: t.accent, border: '1px solid rgba(0,0,0,0.15)' }} />
                      <span style={{ width: '1.1rem', height: '1.1rem', borderRadius: '50%', background: t.bg, border: '1px solid rgba(0,0,0,0.15)' }} />
                    </span>
                    <strong style={{ color: t.accent }}>{t.name}</strong>
                    {selected && <span className="gv-badge gv-badge-gold" style={{ marginLeft: '0.5rem' }}>Current</span>}
                    <span style={{ display: 'block', marginTop: '0.45rem', background: t.accent, color: '#fff', borderRadius: '0.25rem', padding: '0.28rem 0.5rem', fontSize: '0.82rem', textAlign: 'center' }}>
                      {themeBusy === t.key ? <><VaultWheel size="sm" /> Saving…</> : 'Button preview'}
                    </span>
                  </button>
                );
              })}
            </div>
            {!profile?.canSetTheme && <p className="gv-muted" style={{ marginBottom: 0 }}>Only a company admin can change the theme.</p>}
          </div>

          <div style={{ border: '1px solid var(--gv-line)', borderLeft: '0.25rem solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginBottom: '1.25rem', background: 'var(--gv-surface)' }}>
            <strong>Set by the GoldVault operator</strong>{' '}
            <span className="gv-muted">— the details below are changed by the operator; the company icon and website theme above are yours to choose.</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(22rem, 100%), 1fr))', gap: '1.25rem', marginBottom: '1.25rem' }}>
            {/* Identity */}
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h3 style={{ marginTop: 0 }}>Company</h3>
              <table className="gv-table">
                <tbody>
                  <Row label="Company name">{c.name}</Row>
                  <Row label="Company code">{c.code ?? '—'}</Row>
                  <Row label="Status">{STATUS_LABEL[c.status] ?? c.status}</Row>
                </tbody>
              </table>
              <h4 style={{ marginBottom: '0.5rem' }}>Branches</h4>
              <table className="gv-table">
                <thead><tr><th>Branch</th><th>Code</th><th>Opening position</th></tr></thead>
                <tbody>
                  {profile.branches.map((b) => (
                    <tr key={b.id}>
                      <td>{b.name}</td>
                      <td>{b.code}</td>
                      <td>{b.is_opened ? 'Opened' : 'Not opened yet'}</td>
                    </tr>
                  ))}
                  {profile.branches.length === 0 && (
                    <tr><td colSpan={3} className="gv-muted">No branches.</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Branding values */}
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h3 style={{ marginTop: 0 }}>Branding</h3>
              <table className="gv-table">
                <tbody>
                  <Row label="Software name">{c.software_name?.trim() ? c.software_name : <>GoldVault <span className="gv-muted">(default)</span></>}</Row>
                  <Row label="Tagline">{c.tagline?.trim() ? c.tagline : <span className="gv-muted">Not set</span>}</Row>
                  <Row label="Receipt footer">
                    {c.receipt_footer?.trim()
                      ? <span style={{ whiteSpace: 'pre-wrap' }}>{c.receipt_footer}</span>
                      : <span className="gv-muted">Not set</span>}
                  </Row>
                  <Row label="Company icon">
                    {hasLogo ? 'Added' : <span className="gv-muted">Not added</span>}
                  </Row>
                </tbody>
              </table>
            </div>
          </div>

          {/* Live preview */}
          <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
            <h3 style={{ marginTop: 0 }}>Preview</h3>
            <div style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', overflow: 'hidden' }}>
              <div className="gv-header" style={{ paddingLeft: '1.25rem' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="gv-header-brand-icon" src="/brand/icon-192.webp" alt="" width={192} height={192} />
                <span className="gv-brand">{softwareName}</span>
                <span className="gv-header-sep" aria-hidden="true">·</span>
                <CompanyLogoMark company={c} companyName={c.name} />
                <span className="gv-company">
                  {c.name}{c.code ? ` [${c.code}]` : ''}{profile.branches[0] ? ` — ${profile.branches[0].name}` : ''}
                </span>
              </div>
              {c.tagline?.trim() && (
                <div style={{ padding: '0.5rem 1.25rem', borderBottom: '1px solid var(--gv-line)' }} className="gv-muted">
                  {c.tagline}
                </div>
              )}
              <div style={{ padding: '1rem 1.25rem' }}>
                <p className="gv-muted" style={{ margin: '0 0 0.5rem' }}>… voucher lines …</p>
                <p style={{ margin: 0, whiteSpace: 'pre-wrap', borderTop: '1px dashed var(--gv-line)', paddingTop: '0.5rem' }}>
                  {c.receipt_footer?.trim() ? c.receipt_footer : <span className="gv-muted">No receipt footer set.</span>}
                </p>
              </div>
            </div>
          </div>

          {/* Settings (read-only) */}
          <div className="gv-card" style={{ padding: '1rem' }}>
            <h3 style={{ marginTop: 0 }}>Company settings</h3>
            <table className="gv-table">
              <tbody>
                <Row label="CNIC needed for old-gold purchases of">
                  {c.cnic_threshold != null
                    ? <>Rs {Number(c.cnic_threshold).toLocaleString('en-PK', { maximumFractionDigits: 0 })} and above</>
                    : <span className="gv-muted">Not set</span>}
                </Row>
                <Row label="Sales discount needing approval">
                  {c.sales_discount_limit_percent != null
                    ? <>Above {Number(c.sales_discount_limit_percent)}% on a ready-made sale</>
                    : <span className="gv-muted">Not set</span>}
                </Row>
                <Row label="Workshop expected wastage">
                  {c.workshop_wastage_method
                    ? <>{c.workshop_wastage_method === 'per_10g' ? 'Per 10 g issued' : 'Percentage of issued'} · rate {c.workshop_wastage_rate ?? '—'}</>
                    : <span className="gv-muted">Not set</span>}
                </Row>
              </tbody>
            </table>
          </div>
        </>
      )}
      {confirmRemoveLogo && c && (
        <ConfirmAction
          title="Remove company icon"
          impact={`The icon for ${c.name} will be removed. The empty place will show on top of the menu before the company name.`}
          confirmLabel="Remove icon"
          busyLabel="Removing…"
          busy={logoBusy}
          onConfirm={removeLogo}
          onCancel={() => setConfirmRemoveLogo(false)}
        />
      )}
    </div>
  );
}
