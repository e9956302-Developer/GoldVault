'use client';
import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ContactInput } from '@/components/contact-input';
import { api, getToken } from '@/lib/api';
import { MarketRatesProvider, MarketRatesCard, MarketRatesDetails } from '@/components/market-rates';
import Reveal from '@/components/reveal';
import { Parallax, ParallaxProvider } from 'react-scroll-parallax';
import {
  applyLandingMode,
  computeAutoMode,
  saveMode,
  savedMode,
  type LandingMode,
} from '@/components/landing-mode';
import { NumericInput } from '@/components/numeric-input';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

// Scroll parallax (9 Dec 2026): landing page only, applied to the hero
// visual, the #screens panels and the hero rates card. Disabled — zero
// transform, natural position — under prefers-reduced-motion and at
// narrow widths (48rem and below). Starts disabled and only enables
// after the media checks pass, so reduced-motion visitors never see a
// moving frame. The provider wraps this page's tree only, never the
// shell or any signed-in screen. Travel distances are specified in rem
// (the design values below); parallax-controller accepts only
// px / % / vh / vw, so the hook converts rem through the live root font
// size — the distances still track the root size exactly as rem does.
function useParallax() {
  const [state, setState] = useState({ off: true, pxPerRem: 16 });
  useEffect(() => {
    const mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mqNarrow = window.matchMedia('(max-width: 48rem)');
    const update = () =>
      setState({
        off: mqMotion.matches || mqNarrow.matches,
        pxPerRem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
      });
    update();
    mqMotion.addEventListener('change', update);
    mqNarrow.addEventListener('change', update);
    window.addEventListener('resize', update);
    return () => {
      mqMotion.removeEventListener('change', update);
      mqNarrow.removeEventListener('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return state;
}

// Public landing page (route /). The shell layout renders this route bare
// (no sidebar/header, no auth redirect) — see (shell)/layout.tsx public mode.
// Signed-in visitors get an "Open GoldVault" CTA to /home; everyone else
// gets Login CTAs to /login. All colours come from the --gv-* tokens.
// Structure: landing reorganisation (13 modules) + plans redesign
// (four plans incl. two Basic options, Monthly/Yearly toggle, 38-row comparison) — Dec 2026.

const wrap: React.CSSProperties = { maxWidth: '76rem', margin: '0 auto', padding: '0 1.25rem' };
const sectionPad: React.CSSProperties = { paddingTop: '2.5rem', paddingBottom: '0.5rem' };
const sectionPadWide: React.CSSProperties = { paddingTop: '3.5rem', paddingBottom: '0.5rem' };
const mono: React.CSSProperties = { fontFamily: 'var(--gv-font-mono)', fontVariantNumeric: 'tabular-nums' };

function Section({ id, title, children, hideTitle, wide, eyebrow }: { id: string; title: string; children: ReactNode; hideTitle?: boolean; wide?: boolean; eyebrow?: string }) {
  return (
    <section id={id} style={wide ? sectionPadWide : sectionPad} aria-label={title}>
      {eyebrow && !hideTitle ? <p className="gv-lp-eyebrow">{eyebrow}</p> : null}
      <h2 className={hideTitle ? 'gv-visually-hidden' : undefined} style={hideTitle ? undefined : { marginTop: 0 }} tabIndex={-1}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Icon({ d, size = '1.25rem' }: { d: string[]; size?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: '0 0 auto' }}>
      {d.map((p, i) => (
        <path key={i} d={p} />
      ))}
    </svg>
  );
}

const ICONS = {
  sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z', 'M12 2v2', 'M12 20v2', 'M4.93 4.93l1.41 1.41', 'M17.66 17.66l1.41 1.41', 'M2 12h2', 'M20 12h2', 'M6.34 17.66l-1.41 1.41', 'M19.07 4.93l-1.41 1.41'],
  moon: ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'],
  scale: ['M12 3v18', 'M5 7l7-4 7 4', 'M3 13l2-6 2 6a3.2 3.2 0 0 1-4 0Z', 'M17 13l2-6 2 6a3.2 3.2 0 0 1-4 0Z', 'M8 21h8'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  list: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  database: ['M12 8c4.97 0 9-1.34 9-3s-4.03-3-9-3-9 1.34-9 3 4.03 3 9 3Z', 'M21 12c0 1.66-4.03 3-9 3s-9-1.34-9-3', 'M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5'],
  key: ['M21 2l-2 2', 'M15.5 7.5 19 4', 'M11.5 11.5a5 5 0 1 1-7 7 5 5 0 0 1 7-7Z', 'M4.5 19.5 9 15'],
  lock: ['M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  fileCheck: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6', 'M9 15l2 2 4-4'],
  building: ['M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z', 'M2 22h20', 'M9 6h1m4 0h1M9 10h1m4 0h1M9 14h1m4 0h1'],
  check: ['M4 12.5 9.5 18 20 6.5'],
  minus: ['M5 12h14'],
  cross: ['M6 6l12 12', 'M18 6 6 18'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  up: ['M12 19V5', 'M6 11l6-6 6 6'],
};

function Tile({ icon, title, line }: { icon: string[]; title: string; line: string }) {
  return (
    <div className="gv-card gv-module">
      <div style={{ color: 'var(--gv-muted)', marginBottom: '0.5rem' }}>
        <Icon d={icon} />
      </div>
      <h3>{title}</h3>
      <p style={{ margin: 0 }}>{line}</p>
    </div>
  );
}

const trialInput: React.CSSProperties = {
  padding: '0.5rem 0.75rem', border: '1px solid var(--gv-line)', borderRadius: '0.25rem', width: '100%',
};
const trialField: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.25rem', fontWeight: 600 };

// Trial request form (REQ-128): posts to the public /trial-requests
// endpoint; the SaaS admin team works the requests in /admin/trial-requests
// and converts them into trial companies. Unchanged by the reorganisation.
function TrialForm() {
  const [form, setForm] = useState({
    fullName: '', shopName: '', email: '', phone: '', whatsapp: '',
    city: '', address: '', branchesWanted: '', notes: '',
  });
  const [sameAsPhone, setSameAsPhone] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    setError('');
    const whatsapp = sameAsPhone ? form.phone.trim() : form.whatsapp.trim();
    if (form.fullName.trim().length < 2) return setError('Enter your full name');
    if (form.shopName.trim().length < 2) return setError('Enter your shop or company name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return setError('Enter a valid email address');
    if (!/^[+\d][\d\s-]{6,19}$/.test(form.phone.trim())) return setError('Enter a valid phone number');
    if (!/^[+\d][\d\s-]{6,19}$/.test(whatsapp)) return setError('Enter a valid WhatsApp number');
    setBusy(true);
    try {
      await api('/trial-requests', {
        method: 'POST',
        body: JSON.stringify({
          fullName: form.fullName.trim(),
          shopName: form.shopName.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          whatsapp,
          city: form.city.trim() || undefined,
          address: form.address.trim() || undefined,
          branchesWanted: form.branchesWanted ? Number(form.branchesWanted) : undefined,
          notes: form.notes.trim() || undefined,
        }),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your request. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="gv-card" role="status" style={{ maxWidth: '44rem' }}>
        <h3 style={{ marginTop: 0 }}>Request received</h3>
        <p style={{ marginBottom: 0 }}>
          Thank you, {form.fullName.split(' ')[0]}. Our team will contact you on your phone / WhatsApp
          ({sameAsPhone ? form.phone : form.whatsapp}) to set up your free trial company for {form.shopName}.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="gv-card" style={{ maxWidth: '44rem', display: 'grid', gap: '1rem' }} aria-label="Request a free trial">
      <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))' }}>
        <label style={trialField}>
          Your full name *
          <input required value={form.fullName} onChange={set('fullName')} style={trialInput} autoComplete="name" />
        </label>
        <label style={trialField}>
          Shop / company name *
          <input required value={form.shopName} onChange={set('shopName')} style={trialInput} autoComplete="organization" />
        </label>
        <label style={trialField}>
          Email *
          <ContactInput kind="email" label="Email" required value={form.email} onChange={set('email')} style={trialInput} autoComplete="email" />
        </label>
        <label style={trialField}>
          Phone number *
          <ContactInput kind="phone" label="Phone number" required value={form.phone} style={trialInput} autoComplete="tel"
            onChange={(e) => { set('phone')(e); if (/^0[24-9]/.test(e.target.value)) setSameAsPhone(false); }} />
        </label>
        <label style={trialField}>
          WhatsApp number *
          <ContactInput
            kind="mobile"
            label="WhatsApp number"
            required={!sameAsPhone}
            value={sameAsPhone ? form.phone : form.whatsapp}
            onChange={set('whatsapp')}
            disabled={sameAsPhone}
            style={trialInput}
          />
        </label>
        <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', alignSelf: 'end', paddingBottom: '0.5rem' }}>
          <input type="checkbox" checked={sameAsPhone} onChange={(e) => setSameAsPhone(e.target.checked)} />
          WhatsApp is the same as my phone number
        </label>
        <label style={trialField}>
          City
          <input value={form.city} onChange={set('city')} style={trialInput} autoComplete="address-level2" />
        </label>
        <label style={trialField}>
          Number of branches
          <NumericInput kind="count" label="Branches wanted" min={1} max={1000} inputMode="numeric" value={form.branchesWanted} onChange={set('branchesWanted')} style={trialInput} />
        </label>
      </div>
      <label style={trialField}>
        Address
        <textarea value={form.address} onChange={set('address')} style={trialInput} rows={2} autoComplete="street-address" />
      </label>
      <label style={trialField}>
        Anything we should know? (optional)
        <textarea value={form.notes} onChange={set('notes')} style={trialInput} rows={2} />
      </label>
      {error && <p role="alert" style={{ color: 'var(--gv-danger, #b3261e)', margin: 0 }}>{error}</p>}
      <div>
        <button type="submit" className="gv-btn" style={{ width: 'auto' }} disabled={busy}>
          {busy ? <><VaultWheel size="sm" /> Sending…</> : 'Request my free trial'}
        </button>
      </div>
    </form>
  );
}

// ---- Subscription plans (four plans, Dec 2026) ---------------------------
// One data source: TIERS carries every price/limit once; the cards, the
// comparison table headers and the mobile comparison blocks all render
// from TIERS + MATRIX. No price is typed twice. Column order everywhere:
// Basic — Option 1, Basic — Option 2, Medium, Enterprise.
type Billing = 'monthly' | 'yearly';

const TIERS = [
  {
    name: 'Basic — Option 1', monthly: 3000, yearly: 33000, popular: false,
    features: ['Gold/Cash Receive & Payment', 'Gold Cast', 'Products & tagged stock', 'Party balances & reports'],
    limits: ['Staff accounts: up to 5', 'Counters per branch: 1'],
    caption: 'For bullion & casting counters — Gold Cast and Gold/Cash, without Jewellery Orders.',
  },
  {
    name: 'Basic — Option 2', monthly: 3000, yearly: 33000, popular: false,
    features: ['Gold/Cash Receive & Payment', 'Wholesale & Jewellery Order', 'Products & tagged stock', 'Party balances & reports'],
    limits: ['Staff accounts: up to 5', 'Counters per branch: 1'],
    caption: 'For jewellery retail — Jewellery Orders and tagged stock, without Gold Cast.',
  },
  {
    name: 'Medium', monthly: 4500, yearly: 49500, popular: true,
    features: ['Everything in Basic', 'Workshop, repairs & melting', 'HR, attendance & payroll', 'Custom print templates & branding'],
    limits: ['Staff accounts: up to 20', 'Counters per branch: up to 2'],
    caption: 'For growing shops with branches and a workshop.',
  },
  {
    name: 'Enterprise', monthly: 6500, yearly: 71500, popular: false,
    features: ['Everything in Medium', 'Biometric attendance import', 'Cross-company design sharing', 'Up to 10 counters per branch'],
    limits: ['Staff accounts: unlimited', 'Counters per branch: up to 10'],
    caption: 'For multi-branch businesses that need everything.',
  },
] as const;

type Cell = boolean | string;
// 8 groups, 38 rows — the owner's packages file (5 Dec 2026) exactly;
// cells are Basic Option 1 / Basic Option 2 / Medium / Enterprise.
const MATRIX: { group: string; rows: { name: string; cells: [Cell, Cell, Cell, Cell] }[] }[] = [
  {
    group: 'Limits',
    rows: [
      { name: 'Staff accounts', cells: ['Up to 5', 'Up to 5', 'Up to 20', 'Unlimited'] },
      { name: 'Cash counters per branch', cells: ['1', '1', 'Up to 2', 'Up to 10'] },
    ],
  },
  {
    group: 'Counter & Sales',
    rows: [
      { name: 'Ready-made tag sales', cells: [true, true, true, true] },
      { name: 'Multiple cash counters with counted open & close', cells: [true, true, true, true] },
      { name: 'Old Gold Purchase', cells: [true, true, true, true] },
    ],
  },
  {
    group: 'Gold Work',
    rows: [
      { name: 'Gold/Cash Receive & Payment', cells: [true, true, true, true] },
      { name: 'Gold Cast', cells: [true, false, true, true] },
      { name: 'Wholesale', cells: [false, true, true, true] },
      { name: 'Jewellery Order', cells: [false, true, true, true] },
      { name: 'Jewellery Receive', cells: [true, true, true, true] },
      { name: 'Melting & Refining', cells: [false, false, true, true] },
      { name: 'Gold & Stock Conversions', cells: [false, false, true, true] },
    ],
  },
  {
    group: 'Workshop & Repairs',
    rows: [
      { name: 'Karigar workshop job cards with partial returns', cells: [false, false, true, true] },
      { name: 'Wastage/loss settlement by authorised decision', cells: [false, false, true, true] },
      { name: 'Repair jobs with intake photo', cells: [false, false, true, true] },
      { name: 'Ready notifications for repairs and orders (CRM)', cells: [false, false, true, true] },
    ],
  },
  {
    group: 'Parties & Stock',
    rows: [
      { name: 'One unified Party master with dual gold + cash balances', cells: [true, true, true, true] },
      { name: 'Products, categories and tagged stock', cells: [true, true, true, true] },
      { name: 'Opening balances & stock', cells: [true, true, true, true] },
      { name: 'Inter-branch stock transfers', cells: [false, false, true, true] },
      { name: 'Photos & attachments on records', cells: [false, false, true, true] },
    ],
  },
  {
    group: 'People',
    rows: [
      { name: 'Employees and salary history', cells: [false, false, true, true] },
      { name: 'Attendance — manual entry', cells: [false, false, true, true] },
      { name: 'Attendance — biometric / machine import', cells: [false, false, false, true] },
      { name: 'Advances and bonuses', cells: [false, false, true, true] },
      { name: 'Monthly payroll', cells: [false, false, true, true] },
    ],
  },
  {
    group: 'Business',
    rows: [
      { name: 'Reports and party ledgers', cells: [true, true, true, true] },
      { name: 'Standard print templates', cells: [true, true, true, true] },
      { name: 'Custom per-company print templates', cells: [false, false, true, true] },
      { name: 'CRM reminders', cells: [false, false, true, true] },
      { name: 'Design-card sharing within your company', cells: [false, false, true, true] },
      { name: 'Design-card sharing with other companies (platform-granted)', cells: [false, false, false, true] },
      { name: 'Your own logo and branding', cells: [false, false, true, true] },
      { name: 'Choice of the 5 company colour themes', cells: [true, true, true, true] },
    ],
  },
  {
    group: 'Security & Platform',
    rows: [
      { name: 'Authenticator (TOTP) two-factor sign-in', cells: [true, true, true, true] },
      { name: 'Complete append-only audit log', cells: [true, true, true, true] },
      { name: 'Nightly backups with point-in-time recovery', cells: [true, true, true, true] },
      { name: 'Data export', cells: [true, true, true, true] },
    ],
  },
];

const fmtRs = (n: number) => `Rs ${n.toLocaleString('en-US')}`;

function CellMark({ value }: { value: Cell }) {
  if (value === true) {
    return (
      <span style={{ color: 'var(--gv-accent-strong)', display: 'inline-flex' }}>
        <Icon d={ICONS.check} size="1.1rem" />
        <span className="gv-visually-hidden">Included</span>
      </span>
    );
  }
  if (value === false) {
    return (
      <span style={{ color: 'var(--gv-muted)', display: 'inline-flex' }}>
        <Icon d={ICONS.minus} size="1.1rem" />
        <span className="gv-visually-hidden">Not included</span>
      </span>
    );
  }
  return <span style={mono}>{value}</span>;
}

const FAQ_ITEMS: [string, string][] = [
  ['Can I run more than one branch?', 'Yes — add as many branches as you need. Each branch is billed at your plan\'s per-branch rate and runs its own counters and staff.'],
  ['Can I run more than one counter in a branch?', 'Yes.'],
  ['What happens when my subscription expires?', 'A 7-day grace period, then operations pause. Your data stays intact and exportable.'],
  ['Can a customer also be my supplier?', 'Yes — one Party record carries both roles, and one gold and one cash balance.'],
  ['Does every sale or purchase have a return?', 'Yes — every document type has a paired Return that reverses the original exactly.'],
];

// FAQ accordion (Part 2.10): real buttons with aria-expanded, one answer
// open at a time, the first open on load; the plus mark is CSS-drawn and
// rotates to a cross when its answer is open.
function FaqAccordion() {
  const [open, setOpen] = useState(0);
  return (
    <div className="gv-lp-faq">
      {FAQ_ITEMS.map(([q, a], i) => {
        const isOpen = open === i;
        return (
          <div key={q} className="gv-lp-faq-item">
            <h3 style={{ margin: 0 }}>
              <button
                type="button"
                className="gv-lp-faq-btn"
                aria-expanded={isOpen}
                aria-controls={`gv-faq-panel-${i}`}
                id={`gv-faq-btn-${i}`}
                onClick={() => setOpen(isOpen ? -1 : i)}
              >
                <span>{q}</span>
                <span className="gv-lp-faq-mark" aria-hidden="true" />
              </button>
            </h3>
            <div id={`gv-faq-panel-${i}`} role="region" aria-labelledby={`gv-faq-btn-${i}`} hidden={!isOpen}>
              <p style={{ marginTop: 0, marginBottom: 0 }}>{a}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PlansSection() {
  const [billing, setBilling] = useState<Billing>('monthly');
  const priceOf = (t: (typeof TIERS)[number]) => (billing === 'monthly' ? t.monthly : t.yearly);
  const periodWord = billing === 'monthly' ? 'month' : 'year';

  return (
    <>
      <p style={{ marginTop: 0 }}>14 days free on every plan. No card required to start.</p>
      <div className="gv-plans-toggle-wrap" style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
        <div className="gv-plans-toggle" role="group" aria-label="Billing period">
          <button type="button" aria-pressed={billing === 'monthly'} onClick={() => setBilling('monthly')}>
            Monthly
          </button>
          <button type="button" aria-pressed={billing === 'yearly'} onClick={() => setBilling('yearly')} aria-label="Yearly, 1 month free">
            Yearly
            <span className="gv-plans-free" aria-hidden="true">1 month free</span>
          </button>
        </div>
      </div>

      <div className="gv-plans-grid gv-plans-grid4">
        {TIERS.map((t) => (
          <div key={t.name} className={`gv-card gv-plan-card${t.popular ? ' popular' : ''}`}>
            {t.popular && <p className="gv-plan-popular-badge">Most popular</p>}
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>{t.name}</h3>
            <div
              className="gv-plan-price"
              key={billing}
              aria-label={`${fmtRs(priceOf(t))} per ${periodWord}, per branch`}
              aria-live="off"
            >
              {fmtRs(priceOf(t))}<span className="gv-plan-period">/{periodWord}</span>
            </div>
            <p style={{ margin: '0.25rem 0 0', color: 'var(--gv-muted)' }}>per branch</p>
            <div style={{ borderTop: '1px solid var(--gv-line)', margin: '1rem 0' }} />
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              {t.limits.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {t.features.map((line) => (
                <li key={line} className="gv-plan-feature">{line}</li>
              ))}
            </ul>
            {t.caption && <p style={{ margin: '0.75rem 0 1rem' }}>{t.caption}</p>}
            <a
              href="#trial"
              className="gv-btn"
              style={{ marginTop: 'auto', width: '100%', textDecoration: 'none', display: 'block', textAlign: 'center', boxSizing: 'border-box' }}
            >
              Start free trial
            </a>
          </div>
        ))}
      </div>

      <p className="gv-plans-note">Additional counters and branches can be added as per request/requirement with further payment.</p>

      <div className="gv-card" style={{ marginTop: '1.5rem', padding: '1rem' }}>
        <div className="gv-plans-table-wrap">
          <table className="gv-plans-table">
            <caption>Compare plans in detail — feature comparison for Basic — Option 1, Basic — Option 2, Medium and Enterprise plans</caption>
            <thead>
              <tr>
                <th className="gv-feature-col" scope="col">Feature</th>
                {TIERS.map((t) => (
                  <th key={t.name} scope="col" className={`gv-cell${t.popular ? ' gv-medium-col' : ''}`}>
                    {t.name}
                    <span className="gv-plan-col-price">{fmtRs(priceOf(t))}/{periodWord}, per branch</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MATRIX.map((g) => (
                <Fragment key={g.group}>
                  <tr className="gv-group-row">
                    <td className="gv-feature-col" colSpan={TIERS.length + 1}>{g.group}</td>
                  </tr>
                  {g.rows.map((row) => (
                    <tr key={row.name}>
                      <th className="gv-feature-col" scope="row">{row.name}</th>
                      {row.cells.map((cell, i) => (
                        <td key={i} className={`gv-cell${TIERS[i].popular ? ' gv-medium-col' : ''}`}>
                          <CellMark value={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        <div className="gv-plans-mobile">
          {TIERS.map((t, ti) => (
            <div key={t.name} className={`gv-card gv-plan-card${t.popular ? ' popular' : ''}`}>
              {t.popular && <p className="gv-plan-popular-badge">Most popular</p>}
              <h3 style={{ marginTop: 0 }}>
                {t.name} — <span style={mono}>{fmtRs(priceOf(t))}/{periodWord}, per branch</span>
              </h3>
              {MATRIX.map((g) => (
                <div key={g.group}>
                  <h4 style={{ margin: '0.75rem 0 0.25rem', fontSize: '0.85rem', color: 'var(--gv-muted)' }}>{g.group}</h4>
                  {g.rows.map((row) => (
                    <div key={row.name} className="gv-plans-mobile-row">
                      <span>{row.name}</span>
                      <b><CellMark value={row.cells[ti]} /></b>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <p style={{ marginTop: '1rem' }}>
        Every plan renews from its current expiry, with a 7-day grace period after expiry — your data stays intact and exportable.
      </p>
    </>
  );
}

// Screenshot fallback visual (Part 4 fallback): a framed sample panel in
// the app's own tokens, used where a live screenshot could not be captured
// in the build environment. Carries the screenshot's intended alt text as
// its accessible label; never a broken image or a stock photo.
// Pre-paint Day/Night bootstrap (9 Dec 2026): runs before the landing
// content paints, reads the saved preference first, else computes the
// AUTO mode from the visitor's timezone sun (mirrors
// components/landing-mode.ts — keep the table and math in sync), else
// the fixed 06:00/19:00 fallback, else Day. Sets the attribute the
// landing token scope keys on; React never renders a mode, so there is
// no flash and no hydration mismatch.
const LANDING_MODE_SCRIPT = `(function(){try{var m=null;try{m=window.localStorage.getItem('gv-landing-mode');}catch(e){}if(m!=='day'&&m!=='night'){m=null;}if(!m){var tz=null;try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone;}catch(e){}var T={'Asia/Karachi':[24.8608,67.0011],'Asia/Lahore':[31.5204,74.3587],'Asia/Kolkata':[28.6139,77.209],'Asia/Calcutta':[28.6139,77.209],'Asia/Dhaka':[23.8103,90.4125],'Asia/Dubai':[25.2048,55.2708],'Asia/Riyadh':[24.7136,46.6753],'Asia/Qatar':[25.2854,51.531],'Asia/Kuwait':[29.3759,47.9774],'Asia/Muscat':[23.588,58.3829],'Asia/Tehran':[35.6892,51.389],'Asia/Kabul':[34.5553,69.2075],'Asia/Almaty':[43.222,76.8512],'Asia/Tashkent':[41.2995,69.2401],'Asia/Colombo':[6.9271,79.8612],'Asia/Kathmandu':[27.7172,85.324],'Asia/Bangkok':[13.7563,100.5018],'Asia/Ho_Chi_Minh':[10.8231,106.6297],'Asia/Manila':[14.5995,120.9842],'Asia/Singapore':[1.3521,103.8198],'Asia/Kuala_Lumpur':[3.139,101.6869],'Asia/Jakarta':[-6.2088,106.8456],'Asia/Shanghai':[31.2304,121.4737],'Asia/Hong_Kong':[22.3193,114.1694],'Asia/Taipei':[25.033,121.5654],'Asia/Tokyo':[35.6762,139.6503],'Asia/Seoul':[37.5665,126.978],'Europe/London':[51.5074,-0.1278],'Europe/Paris':[48.8566,2.3522],'Europe/Berlin':[52.52,13.405],'Europe/Madrid':[40.4168,-3.7038],'Europe/Rome':[41.9028,12.4964],'Europe/Amsterdam':[52.3676,4.9041],'Europe/Istanbul':[41.0082,28.9784],'Europe/Moscow':[55.7558,37.6173],'America/New_York':[40.7128,-74.006],'America/Toronto':[43.6532,-79.3832],'America/Chicago':[41.8781,-87.6298],'America/Denver':[39.7392,-104.9903],'America/Los_Angeles':[34.0522,-118.2437],'America/Vancouver':[49.2827,-123.1207],'America/Mexico_City':[19.4326,-99.1332],'America/Sao_Paulo':[-23.5505,-46.6333],'Africa/Cairo':[30.0444,31.2357],'Africa/Lagos':[6.5244,3.3792],'Africa/Johannesburg':[-26.2041,28.0473],'Australia/Perth':[-31.9505,115.8605],'Australia/Sydney':[-33.8688,151.2093],'Pacific/Auckland':[-36.8485,174.7633],'UTC':[51.5074,-0.1278],'Etc/UTC':[51.5074,-0.1278]};var c=tz?T[tz]:null;var now=new Date();var done=false;if(c){var rad=Math.PI/180,dayMs=86400000,J2000=2451545;var lw=rad*-c[1],phi=rad*c[0];var noon=new Date(now.getFullYear(),now.getMonth(),now.getDate(),12,0,0);var d=noon.valueOf()/dayMs-0.5+2440588-J2000;var n=Math.round(d-0.0009-lw/(2*Math.PI));var ds=0.0009+lw/(2*Math.PI)+n;var M=rad*(357.5291+0.98560028*ds);var Cq=rad*(1.9148*Math.sin(M)+0.02*Math.sin(2*M)+0.0003*Math.sin(3*M));var L=M+Cq+rad*102.9372+Math.PI;var dec=Math.asin(Math.sin(L)*Math.sin(rad*23.4397));var Jnoon=J2000+ds+0.0053*Math.sin(M)-0.0069*Math.sin(2*L);var cosH=(Math.sin(rad*-0.833)-Math.sin(phi)*Math.sin(dec))/(Math.cos(phi)*Math.cos(dec));if(cosH>=-1&&cosH<=1){var H=Math.acos(cosH);var Jset=J2000+(0.0009+(H+lw)/(2*Math.PI)+n)+0.0053*Math.sin(M)-0.0069*Math.sin(2*L);var Jrise=Jnoon-(Jset-Jnoon);var rise=new Date((Jrise+0.5-2440588)*dayMs),set=new Date((Jset+0.5-2440588)*dayMs);m=(now>=rise&&now<set)?'day':'night';done=true;}}if(!done){var h=now.getHours();m=(h>=6&&h<19)?'day':'night';}}document.documentElement.dataset.landingMode=m;}catch(e){document.documentElement.dataset.landingMode='day';}})();`;

function ModeSwitch() {
  const [mode, setMode] = useState<LandingMode>('day');
  const [auto, setAuto] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const saved = savedMode();
    if (saved) {
      setMode(saved);
      setAuto(false);
      applyLandingMode(saved, false);
      return;
    }
    const arm = () => {
      const a = computeAutoMode();
      setMode(a.mode);
      setAuto(true);
      applyLandingMode(a.mode, false);
      const delay = Math.max(1000, a.nextSwitch.getTime() - Date.now());
      timerRef.current = window.setTimeout(() => {
        const animate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const next = computeAutoMode();
        applyLandingMode(next.mode, animate);
        setMode(next.mode);
        arm();
      }, delay);
    };
    arm();
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const flip = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const next: LandingMode = document.documentElement.dataset.landingMode === 'night' ? 'day' : 'night';
    saveMode(next);
    setMode(next);
    setAuto(false);
    applyLandingMode(next, !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  };

  return (
    <span className="gv-lp-mode-wrap">
      <button
        type="button"
        role="switch"
        aria-checked={mode === 'night'}
        aria-label={mode === 'day' ? 'Switch to night mode' : 'Switch to day mode'}
        className="gv-lp-mode-switch"
        onClick={flip}
      >
        <span className="gv-lp-mode-track" aria-hidden="true">
          <span className="gv-lp-mode-thumb">
            <span className="gv-lp-mode-icon-sun">
              <Icon d={ICONS.sun} size="0.95rem" />
            </span>
            <span className="gv-lp-mode-icon-moon">
              <Icon d={ICONS.moon} size="0.95rem" />
            </span>
          </span>
        </span>
      </button>
      {auto && <span className="gv-lp-mode-auto">AUTO</span>}
    </span>
  );
}

function ShotPanel({ label, rows }: { label: string; rows: [string, string][] }) {
  return (
    <div className="gv-lp-shot" role="img" aria-label={label}>
      <div className="gv-lp-shot-bar" aria-hidden="true">
        <i /><i /><i />
        <span style={{ marginLeft: '0.5rem', fontSize: '0.85rem', color: 'var(--gv-muted)', fontWeight: 600 }}>GoldVault</span>
      </div>
      {rows.map(([k, v]) => (
        <div key={k} className="gv-lp-shot-row" aria-hidden="true">
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
    </div>
  );
}

// Module carousel (11 Dec 2026): the Inside GoldVault section shows the six
// module groups as drawn cards travelling left to right in a seamless
// loop (duplicated track, duplicate hidden from assistive technology),
// with arrow buttons, mouse drag and touch swipe for manual movement.
// One JS-driven track offset reconciles auto motion, stepping and
// dragging without jumps: the offset is always wrapped modulo one set
// width into [-setWidth, 0), so the duplicate set makes every wrap
// invisible. Manual control always wins: hover and focus inside pause
// auto movement and resume immediately on mouse-leave / focus-out;
// drag, touch-hold and arrow steps resume after a short idle delay.
// Under prefers-reduced-motion there is no automatic movement and no
// in-picture animation; arrows and drag still step the track.
const MODULE_CARDS: { title: string; bullets: string[] }[] = [
  { title: 'Counter & Sales', bullets: ['Tag sales — a tag never sells twice', 'Multiple counters per branch', 'Old Gold Purchase'] },
  { title: 'Gold Work', bullets: ['Gold/Cash Receive & Payment', 'Gold Cast and Wholesale', 'Jewellery Orders, Melting & Refining'] },
  { title: 'Workshop & Repairs', bullets: ['Karigar job cards, partial returns', 'Wastage settled by authorised decision', 'Repair jobs with intake photo'] },
  { title: 'Parties & Stock', bullets: ['One Party — customer, supplier, refiner', 'Dual gold + cash balances', 'Tagged stock and branch transfers'] },
  { title: 'People', bullets: ['Employees and attendance', 'Advances and bonuses', 'Monthly payroll'] },
  { title: 'Business', bullets: ['Reports and party ledgers', 'Photos, print templates, CRM reminders', 'Design-card sharing between shops'] },
];

function ModulePicture({ index }: { index: number }) {
  if (index === 0) {
    // Jewellery tag card with barcode and travelling scan line.
    return (
      <div className="gv-lp-pic" aria-hidden="true">
        <div className="gv-lp-pic-row"><span>Tag GV-1042</span><b>22K</b></div>
        <div className="gv-lp-pic-row"><span>Net weight</span><b>4.250 g</b></div>
        <div className="gv-lp-pic-row"><span>Price</span><b>Rs 148,200</b></div>
        <div className="gv-lp-barcode">
          {[3, 1, 2, 1, 4, 1, 2, 3, 1, 2, 1, 4, 2, 1, 3, 1, 2, 1].map((w, i) => (
            <i key={i} style={{ width: `${w * 0.09}rem` }} />
          ))}
          <span className="gv-lp-scanline" />
        </div>
      </div>
    );
  }
  if (index === 1) {
    // Gold cast entry panel with Previous -> Updated balance line.
    return (
      <div className="gv-lp-pic" aria-hidden="true">
        <div className="gv-lp-pic-row"><span>Product</span><b>Cast bar 24K</b></div>
        <div className="gv-lp-pic-row"><span>Cast weight</span><b>50.000 g</b></div>
        <div className="gv-lp-pic-row"><span>Net weight</span><b>49.375 g</b></div>
        <div className="gv-lp-pic-row gv-lp-pic-balance">
          <span>Gold balance</span>
          <span className="gv-lp-pic-balance-figs"><span>128.450 g</span><span aria-hidden="true">→</span><b className="gv-lp-pic-updated">177.825 g</b></span>
        </div>
      </div>
    );
  }
  if (index === 2) {
    // Karigar job card with returned-portion progress bar.
    return (
      <div className="gv-lp-pic" aria-hidden="true">
        <div className="gv-lp-pic-row"><span>Karigar</span><b>Workshop job 118</b></div>
        <div className="gv-lp-pic-row"><span>Issued</span><b>25.000 g</b></div>
        <div className="gv-lp-pic-row"><span>Returned</span><b>17.500 g</b></div>
        <div className="gv-lp-progress"><span className="gv-lp-progress-fill" /></div>
      </div>
    );
  }
  if (index === 3) {
    // Party card with dual balances and tagged-stock chips.
    return (
      <div className="gv-lp-pic" aria-hidden="true">
        <div className="gv-lp-pic-row"><span>Party</span><b>Customer · Supplier</b></div>
        <div className="gv-lp-pic-dual">
          <div><span>Gold balance</span><b>128.450 g</b></div>
          <div><span>Cash balance</span><b>Rs 245,000</b></div>
        </div>
        <div className="gv-lp-pic-chips">
          <span className="gv-lp-pic-chip"><i className="gv-lp-pic-chip-dot" />Tag GV-1042</span>
          <span className="gv-lp-pic-chip"><i className="gv-lp-pic-chip-dot" />Tag GV-1043</span>
        </div>
      </div>
    );
  }
  if (index === 4) {
    // Attendance week dots above a payroll row.
    return (
      <div className="gv-lp-pic" aria-hidden="true">
        <div className="gv-lp-pic-row"><span>Attendance this week</span><b>6 of 7</b></div>
        <div className="gv-lp-week">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
            <span key={i} className="gv-lp-day">
              <i className={i < 6 ? 'gv-lp-day-dot gv-lp-day-present' : 'gv-lp-day-dot'} style={{ animationDelay: `${i * 0.35}s` }} />
              {d}
            </span>
          ))}
        </div>
        <div className="gv-lp-pic-row"><span>Payroll — net salary</span><b>Rs 85,000</b></div>
      </div>
    );
  }
  // Report panel: three bars and two ledger lines.
  return (
    <div className="gv-lp-pic" aria-hidden="true">
      <div className="gv-lp-bars">
        <span className="gv-lp-bar" style={{ height: '45%', animationDelay: '0s' }} />
        <span className="gv-lp-bar" style={{ height: '75%', animationDelay: '0.25s' }} />
        <span className="gv-lp-bar" style={{ height: '100%', animationDelay: '0.5s' }} />
      </div>
      <div className="gv-lp-pic-row"><span>Sales today</span><b>Rs 86,500</b></div>
      <div className="gv-lp-pic-row"><span>Net position</span><b>Rs 82,300</b></div>
    </div>
  );
}

function ModuleCarousel() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(0);
  const stepRef = useRef(0);
  const hoverRef = useRef(false);
  const focusRef = useRef(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startOffset: number; moved: boolean } | null>(null);
  const resumeAtRef = useRef(0);
  const tweenRef = useRef<{ from: number; to: number; start: number; duration: number } | null>(null);
  const reducedRef = useRef(false);

  useEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedRef.current = mq.matches;
    const onMq = () => { reducedRef.current = mq.matches; };
    mq.addEventListener('change', onMq);

    const measure = () => {
      const first = track.querySelector<HTMLElement>('.gv-lp-module-card');
      if (!first) return;
      const gap = parseFloat(getComputedStyle(track).columnGap) || 16;
      stepRef.current = first.offsetWidth + gap;
      // Keep the current position, wrapped into the canonical range.
      const setWidth = stepRef.current * MODULE_CARDS.length;
      if (setWidth > 0) {
        offsetRef.current = -setWidth + (((offsetRef.current % setWidth) + setWidth) % setWidth);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(viewport);

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const step = stepRef.current;
      const setWidth = step * MODULE_CARDS.length;
      if (setWidth > 0) {
        const tween = tweenRef.current;
        if (tween) {
          const t = Math.min(1, (now - tween.start) / tween.duration);
          const eased = 1 - Math.pow(1 - t, 3);
          offsetRef.current = tween.from + (tween.to - tween.from) * eased;
          if (t >= 1) {
            tweenRef.current = null;
            resumeAtRef.current = now + 4000;
          }
        } else if (
          !reducedRef.current && !hoverRef.current && !focusRef.current && !dragRef.current && now >= resumeAtRef.current
        ) {
          // Left to right: the offset grows; one full set in ~52s.
          offsetRef.current += (setWidth / 52000) * dt;
        }
        // The applied transform is always wrapped into [-setWidth, 0);
        // the stored offset may run past either end during a step or
        // drag, and the duplicate set makes the wrap invisible.
        const applied = -setWidth + (((offsetRef.current % setWidth) + setWidth) % setWidth);
        track.style.transform = `translateX(${applied}px)`;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mq.removeEventListener('change', onMq);
    };
  }, []);

  const stepBy = (direction: 1 | -1) => {
    const step = stepRef.current;
    if (!step) return;
    // Next advances one card (track moves left); Previous returns one.
    tweenRef.current = {
      from: offsetRef.current,
      to: offsetRef.current - direction * step,
      start: performance.now(),
      duration: 500,
    };
    resumeAtRef.current = performance.now() + 4500;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    tweenRef.current = null;
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startOffset: offsetRef.current, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 3) drag.moved = true;
    offsetRef.current = drag.startOffset + dx;
    const setWidth = stepRef.current * MODULE_CARDS.length;
    if (trackRef.current && setWidth > 0) {
      const applied = -setWidth + (((offsetRef.current % setWidth) + setWidth) % setWidth);
      trackRef.current.style.transform = `translateX(${applied}px)`;
    }
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    const step = stepRef.current;
    if (step > 0) {
      // Snap to the nearest card boundary.
      const target = Math.round(offsetRef.current / step) * step;
      tweenRef.current = { from: offsetRef.current, to: target, start: performance.now(), duration: 400 };
    }
    resumeAtRef.current = performance.now() + 4400;
  };

  const renderSet = (duplicate: boolean) => (
    <div className="gv-lp-carousel-set" aria-hidden={duplicate || undefined}>
      {MODULE_CARDS.map((card, i) => (
        <article key={card.title} className="gv-card gv-lp-module-card">
          <ModulePicture index={i} />
          <h3>{card.title}</h3>
          <ul>
            {card.bullets.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </article>
      ))}
    </div>
  );

  return (
    <div
      className="gv-lp-carousel"
      role="region"
      aria-label="GoldVault modules"
      onMouseEnter={() => { hoverRef.current = true; }}
      onMouseLeave={() => {
        if (hoverRef.current) {
          hoverRef.current = false;
          // Hover pause ends the moment the pointer leaves: resume now,
          // with no idle delay (arrow/drag keep their idle resume).
          resumeAtRef.current = performance.now();
        }
      }}
      onFocus={() => { focusRef.current = true; }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          focusRef.current = false;
          resumeAtRef.current = performance.now();
        }
      }}
    >
      <div className="gv-lp-carousel-controls">
        <span className="gv-lp-carousel-arrows">
          <button type="button" className="gv-lp-carousel-btn" aria-label="Previous modules" onClick={() => stepBy(-1)}>
            <Icon d={['M15 5l-7 7 7 7']} size="1.1rem" />
          </button>
          <button type="button" className="gv-lp-carousel-btn" aria-label="Next modules" onClick={() => stepBy(1)}>
            <Icon d={['M9 5l7 7-7 7']} size="1.1rem" />
          </button>
        </span>
      </div>
      <div
        ref={viewportRef}
        className="gv-lp-carousel-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div ref={trackRef} className="gv-lp-carousel-track">
          {renderSet(false)}
          {renderSet(true)}
        </div>
      </div>
    </div>
  );
}

const NAV_LINKS: [string, string][] = [
  ['Home', '#top'],
  ['Inside GoldVault', '#screens'],
  ['Plans', '#plans'],
  ['Security', '#security'],
  ['FAQ', '#faq'],
];

export default function LandingPage() {
  const { off: parallaxOff, pxPerRem } = useParallax();
  // Leaving the landing route removes the mode attribute, so no other
  // screen can ever inherit the landing's mode (isolation).
  useEffect(() => {
    return () => {
      delete document.documentElement.dataset.landingMode;
    };
  }, []);
  const [signedIn, setSignedIn] = useState(false);
  const [videoLang, setVideoLang] = useState<'en' | 'ur'>('en');
  const [menuOpen, setMenuOpen] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  // Header surface (Part 2.1): the gold hairline and faint shadow appear
  // only once the page is scrolled; toggled directly on the element so
  // scrolling never re-renders the page.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const onScroll = () => header.classList.toggle('gv-lp-header-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const headerRef = useRef<HTMLElement>(null);
  const heroH1Ref = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setSignedIn(!!getToken());
  }, []);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > window.innerHeight * 1.5);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Mobile menu: close on resize to desktop width and on outside tap.
  useEffect(() => {
    if (!menuOpen) return;
    const onResize = () => {
      if (window.innerWidth > 48 * parseFloat(getComputedStyle(document.documentElement).fontSize)) setMenuOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [menuOpen]);

  const ctaHref = signedIn ? '/home' : '/login';
  const ctaText = signedIn ? 'Open GoldVault' : 'Login';

  function closeMenuAndFocus(hash: string) {
    setMenuOpen(false);
    window.setTimeout(() => {
      const heading = document.querySelector<HTMLElement>(`${hash} h2, ${hash} h1`);
      heading?.focus({ preventScroll: true });
    }, 350);
  }

  function backToTop() {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    heroH1Ref.current?.focus({ preventScroll: true });
  }

  // Home menu item: smooth-scroll to the very top, close the mobile
  // menu and clear any section hash instead of leaving #top behind.
  function goHome(e: React.MouseEvent) {
    e.preventDefault();
    setMenuOpen(false);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    backToTop();
  }

  return (
    <>
    <script dangerouslySetInnerHTML={{ __html: LANDING_MODE_SCRIPT }} />
    <MarketRatesProvider>
    <ParallaxProvider isDisabled={parallaxOff}>
    <div className="gv-lp" id="top">
      <a href="#main" className="gv-skip">Skip to content</a>

      <header className="gv-lp-header" ref={headerRef}>
        <div className="gv-lp-header-row">
          <a href="#top" className="gv-lp-brand" aria-label="GoldVault — Every gram. Every rupee. Accounted. — back to top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/vault-wheel-static.svg" alt="GoldVault logo" className="gv-lp-brand-logo" />
            <span className="gv-brand-text">
              <span>GoldVault</span>
              <span className="gv-tagline">Every gram. Every rupee. Accounted.</span>
            </span>
          </a>
          <nav className="gv-lp-nav" aria-label="Landing">
            {NAV_LINKS.map(([label, hash]) => (
              <a key={hash} href={hash} onClick={hash === '#top' ? goHome : undefined}>{label}</a>
            ))}
          </nav>
          <div className="gv-lp-actions">
            <ModeSwitch />
            <a href={ctaHref} className="gv-btn" style={{ width: 'auto', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: '2.75rem', boxSizing: 'border-box' }}>
              {signedIn ? 'Open GoldVault' : 'Login'}
            </a>
            <a href="#trial" className="gv-btn-secondary gv-lp-trial-btn" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: '2.75rem', boxSizing: 'border-box' }}>
              Start free trial
            </a>
          </div>
          <button
            ref={menuBtnRef}
            type="button"
            className="gv-lp-menu-btn"
            aria-expanded={menuOpen}
            aria-controls="gv-lp-menu-panel"
            aria-label={menuOpen ? 'Close menu' : 'Menu'}
            onClick={() => setMenuOpen((o) => !o)}
          >
            <Icon d={menuOpen ? ICONS.close : ICONS.menu} size="1.4rem" />
          </button>
        </div>
        <nav
          id="gv-lp-menu-panel"
          aria-label="Landing"
          className={`gv-lp-panel${menuOpen ? ' open' : ''}`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setMenuOpen(false);
              menuBtnRef.current?.focus();
            }
          }}
        >
          <a href="#trial" className="gv-lp-panel-cta" onClick={() => closeMenuAndFocus('#trial')}>Start free trial</a>
          {NAV_LINKS.map(([label, hash]) => (
            <a key={hash} href={hash} onClick={hash === '#top' ? goHome : () => closeMenuAndFocus(hash)}>{label}</a>
          ))}
        </nav>
      </header>

      <main id="main">
        {/* Module 1 — Hero */}
        <div style={{ ...wrap, paddingTop: '2.5rem', paddingBottom: '1rem' }}>
          <div className="gv-lp-hero">
            <Reveal className="gv-lp-hero-head">
              <h1 ref={heroH1Ref} tabIndex={-1} className="gv-lp-h1">
                Gold accounting from the cast to the client.
              </h1>
              <p style={{ fontSize: '1.08rem', marginBottom: 0, maxWidth: '36rem', color: 'var(--gv-muted)' }}>
                Gold Cast, wholesale and party trade, jeweller to jeweller, jeweller to retailer, and retail counter sales — with orders, workshop, payroll and party ledgers in the same system.
              </p>
            </Reveal>
            <Reveal className="gv-lp-hero-cta">
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <a href={ctaHref} className="gv-btn" style={{ width: 'auto', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: '2.75rem', boxSizing: 'border-box' }}>
                  {signedIn ? 'Open GoldVault' : 'Sign in'}
                </a>
                <a href="#plans" className="gv-btn-secondary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: '2.75rem', boxSizing: 'border-box', padding: '0.5rem 1rem' }}>
                  See plans
                </a>
              </div>
            </Reveal>
            <Reveal className="gv-lp-hero-rates">
              <Parallax translateY={[`${0.25 * pxPerRem}px`, `${-0.25 * pxPerRem}px`]} disabled={parallaxOff}>
                <MarketRatesCard />
              </Parallax>
            </Reveal>
            <Reveal className="gv-lp-hero-visual">
              <Parallax translateY={[`${0.75 * pxPerRem}px`, `${-0.75 * pxPerRem}px`]} disabled={parallaxOff} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="gv-card" style={{ padding: '0.75rem' }}>
                <ShotPanel
                  label="GoldVault dashboard showing a branch's modules and today's position"
                  rows={[
                    ['Sales today', 'Rs 86,500'],
                    ['Gold received', '42.750 g'],
                    ['Open counters', '3'],
                    ['Orders due today', '2'],
                  ]}
                />
              </div>
              <div className="gv-card" aria-label="Sample party position">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0, fontSize: '1rem' }}>Party position</h2>
                </div>
                <table className="gv-table" style={{ marginTop: '0.75rem' }}>
                  <tbody>
                    <tr>
                      <th scope="row">Gold balance</th>
                      <td className="gv-num" style={mono}>128.450 g</td>
                    </tr>
                    <tr>
                      <th scope="row">Cash balance</th>
                      <td className="gv-num" style={mono}>Rs 245,000</td>
                    </tr>
                    <tr>
                      <th scope="row">Today&apos;s counter</th>
                      <td className="gv-num" style={mono}>Rs 86,500</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              </Parallax>
            </Reveal>
          </div>
        </div>

        <div style={wrap}>
          {/* Module 2 — Trust strip */}
          <Section id="why" title="Why GoldVault" hideTitle>
              <div className="gv-grid gv-lp-trust">
                <Tile icon={ICONS.scale} title="Exact gold accounting" line="Every gram and every rupee, accounted to the last decimal." />
                <Tile icon={ICONS.undo} title="Every transaction has a Return" line="Reverses the original exactly." />
                <Tile icon={ICONS.list} title="Complete audit log" line="Who changed what, when, from where." />
                <Tile icon={ICONS.database} title="Backups" line="Nightly, with point-in-time recovery." />
              </div>
          </Section>

          {/* Module 3 — Watch: a deliberate dark band in both modes. */}
          <section id="watch" aria-label="See GoldVault in action" style={{ scrollMarginTop: '5rem' }}>
            <div className="gv-lp-band">
              <div className="gv-lp-band-inner">
              <h2 style={{ marginTop: 0 }} tabIndex={-1}>See GoldVault in action</h2>
              <div
                role="group"
                aria-label="Video language"
                style={{
                  display: 'inline-flex',
                  padding: '0.25rem',
                  gap: '0.25rem',
                  marginBottom: '0.75rem',
                  background: 'var(--gv-surface-2)',
                  border: '1px solid var(--gv-line)',
                  borderRadius: '999px',
                }}
              >
                {([['en', 'English'], ['ur', 'اردو']] as const).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setVideoLang(code)}
                    aria-pressed={videoLang === code}
                    style={{
                      border: 'none',
                      cursor: 'pointer',
                      padding: '0.25rem 0.75rem',
                      borderRadius: '999px',
                      fontSize: '0.85rem',
                      fontWeight: 600,
                      lineHeight: 1.25,
                      transition: 'background 150ms ease, color 150ms ease, box-shadow 150ms ease',
                      background: videoLang === code ? 'var(--gv-accent)' : 'transparent',
                      color: videoLang === code ? 'var(--gv-accent-ink)' : 'var(--gv-muted)',
                      boxShadow: videoLang === code ? '0 1px 4px rgba(31, 36, 48, 0.25)' : 'none',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <video
                key={videoLang}
                controls
                preload="metadata"
                playsInline
                style={{ width: '100%', maxWidth: '60rem', display: 'block', marginInline: 'auto', aspectRatio: '16 / 9', borderRadius: '0.75rem', border: '1px solid var(--gv-accent)', boxShadow: '0 1.5rem 3rem rgba(0, 0, 0, 0.45)', background: '#000' }}
                aria-label="GoldVault promotional video"
              >
                {videoLang === 'en' ? (
                  <>
                    <source src="/promo/goldvault-promo.mp4" type="video/mp4" />
                    <track kind="captions" src="/promo/captions.vtt" srcLang="en" label="English" default />
                  </>
                ) : (
                  <>
                    <source src="/promo/goldvault-promo-ur.mp4" type="video/mp4" />
                    <track kind="captions" src="/promo/captions-ur.vtt" srcLang="ur" label="اردو" default />
                  </>
                )}
                Your browser does not support the video tag.
              </video>
              </div>
            </div>
          </section>

          {/* Module 4 — Inside GoldVault: animated module carousel (11 Dec 2026) */}
          <Section id="screens" title="Inside GoldVault">
            <ModuleCarousel />
          </Section>

          {/* Module 6 — How it works */}
          <Section id="how" title="How it works">
            <div className="gv-lp-timeline">
              {[
                '1. Your company is set up — company and first branch created for you.',
                '2. Pick a plan — your modules switch on at once.',
                '3. Start at the counter — staff sign in with their own roles.',
              ].map((line) => (
                <div key={line} className="gv-lp-step">
                  <span className="gv-lp-step-disc" aria-hidden="true" />
                  <h3 style={{ fontSize: '1rem', lineHeight: 1.45, margin: 0 }}>{line}</h3>
                </div>
              ))}
            </div>
          </Section>

          {/* Module 7 — Live rates details (opens from the hero card's Details) */}
          <section id="rates" aria-label="Live rates" style={{ scrollMarginTop: '5rem' }}>
            <MarketRatesDetails />
          </section>

          {/* Module 8 — Plans */}
          <Section id="plans" title="Subscription plans" wide eyebrow="Plans">
            <PlansSection />
          </Section>

          {/* Module 9 — Security: a quiet band on the muted surface. */}
          <section id="security" aria-label="Security" style={{ scrollMarginTop: '5rem' }}>
            <div className="gv-lp-band-muted">
              <div className="gv-lp-band-inner">
              <h2 style={{ marginTop: 0 }} tabIndex={-1}>Security</h2>
            <div className="gv-grid gv-lp-security-grid">
              {[
                [ICONS.key, 'Authenticator sign-in', 'Two-factor for owners and managers.'],
                [ICONS.lock, 'Sign-in protection', 'Lockout and a full sign-in log.'],
                [ICONS.fileCheck, 'Append-only audit log', 'Entries can never be edited.'],
                [ICONS.building, 'Company isolation', 'Your data separate from every other company.'],
              ].map(([icon, title, line]) => (
                <Tile key={title as string} icon={icon as string[]} title={title as string} line={line as string} />
              ))}
            </div>
              </div>
            </div>
          </section>

          {/* Module 10 — Trial: split panel on the warm tinted surface. */}
          <section id="trial" aria-label="Start your free trial" style={sectionPadWide}>
            <div className="gv-lp-trial-panel">
              <div className="gv-lp-trial-head">
                <h2 style={{ marginTop: 0 }} tabIndex={-1}>Start your free trial</h2>
                <p style={{ marginBottom: 0 }}>
                  Tell us about your shop — we set up your trial company and contact you.
                </p>
              </div>
              <TrialForm />
            </div>
          </section>

          {/* Module 11 — FAQ */}
          <Section id="faq" title="FAQ">
            <FaqAccordion />
          </Section>

          {/* Module 12 — Final call to action: the second dark band. */}
          <section aria-label="Get started" style={{ paddingTop: '2.5rem' }}>
            <div className="gv-lp-band">
              <div className="gv-lp-band-inner" style={{ textAlign: 'center' }}>
                <h2 className="gv-lp-cta-line" style={{ marginTop: 0 }}>Run your whole jewellery business in GoldVault</h2>
                <a href={ctaHref} className="gv-btn" style={{ width: 'auto', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', minHeight: '2.75rem', boxSizing: 'border-box' }}>
                  {ctaText}
                </a>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Module 13 — Footer */}
      <footer style={{ borderTop: '1px solid var(--gv-line)', background: 'var(--gv-surface)' }}>
        <div style={{ ...wrap, paddingTop: '1.25rem', paddingBottom: '1.25rem', display: 'flex', gap: '1.25rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/vault-wheel-static.svg" alt="GoldVault logo" className="gv-lp-brand-logo" />
            <span className="gv-brand-text">
              <span style={{ fontWeight: 600, color: 'var(--gv-ink)' }}>GoldVault</span>
              <span className="gv-tagline">Every gram. Every rupee. Accounted.</span>
            </span>
          </span>
          <a href="#top">Back to top</a>
          <a href="#screens">Modules</a>
          <a href="#plans">Plans</a>
          <a href="#trial">Free trial</a>
          <a href={ctaHref}>Login</a>
          <a href="/forgot-password">Forgot password</a>
        </div>
      </footer>

      <button
        type="button"
        className={`gv-lp-top-btn${showTop ? ' show' : ''}`}
        aria-label="Back to top"
        onClick={backToTop}
        tabIndex={showTop ? 0 : -1}
      >
        <Icon d={ICONS.up} size="1.3rem" />
      </button>
    </div>
    </ParallaxProvider>
    </MarketRatesProvider>
    </>
  );
}
