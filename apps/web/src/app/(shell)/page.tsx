'use client';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, getToken } from '@/lib/api';
import { MarketRatesProvider, MarketRatesCard, MarketRatesDetails } from '@/components/market-rates';

// Public landing page (route /). The shell layout renders this route bare
// (no sidebar/header, no auth redirect) — see (shell)/layout.tsx public mode.
// Signed-in visitors get an "Open GoldVault" CTA to /home; everyone else
// gets Login CTAs to /login. All colours come from the --gv-* tokens.

const wrap: React.CSSProperties = { maxWidth: '76rem', margin: '0 auto', padding: '0 1.25rem' };
const sectionPad: React.CSSProperties = { paddingTop: '2.5rem', paddingBottom: '0.5rem' };
const mono: React.CSSProperties = { fontFamily: 'var(--gv-font-mono)', fontVariantNumeric: 'tabular-nums' };

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} style={sectionPad} aria-label={title}>
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      {children}
    </section>
  );
}

function CardList({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="gv-card gv-module">
      <h3>{title}</h3>
      <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

const trialInput: React.CSSProperties = {
  padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%',
};
const trialField: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.3rem', fontWeight: 600 };

// Trial request form (REQ-128): posts to the public /trial-requests
// endpoint; the SaaS admin team works the requests in /admin/trial-requests
// and converts them into trial companies.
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
    <form onSubmit={submit} className="gv-card" style={{ maxWidth: '44rem', display: 'grid', gap: '0.9rem' }} aria-label="Request a free trial">
      <div style={{ display: 'grid', gap: '0.9rem', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))' }}>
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
          <input required type="email" value={form.email} onChange={set('email')} style={trialInput} autoComplete="email" />
        </label>
        <label style={trialField}>
          Phone number *
          <input required type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} style={trialInput} autoComplete="tel" placeholder="03xx xxxxxxx" />
        </label>
        <label style={trialField}>
          WhatsApp number *
          <input
            required={!sameAsPhone}
            type="tel"
            inputMode="tel"
            value={sameAsPhone ? form.phone : form.whatsapp}
            onChange={set('whatsapp')}
            disabled={sameAsPhone}
            style={trialInput}
            placeholder="03xx xxxxxxx"
          />
        </label>
        <label style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', alignSelf: 'end', paddingBottom: '0.55rem' }}>
          <input type="checkbox" checked={sameAsPhone} onChange={(e) => setSameAsPhone(e.target.checked)} />
          WhatsApp is the same as my phone number
        </label>
        <label style={trialField}>
          City
          <input value={form.city} onChange={set('city')} style={trialInput} autoComplete="address-level2" />
        </label>
        <label style={trialField}>
          Number of branches
          <input type="number" min={1} max={1000} step={1} inputMode="numeric" value={form.branchesWanted} onChange={set('branchesWanted')} style={trialInput} />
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
          {busy ? 'Sending…' : 'Request my free trial'}
        </button>
      </div>
    </form>
  );
}

export default function LandingPage() {
  const [signedIn, setSignedIn] = useState(false);
  const [videoLang, setVideoLang] = useState<'en' | 'ur'>('en');

  useEffect(() => {
    setSignedIn(!!getToken());
  }, []);

  const ctaHref = signedIn ? '/home' : '/login';
  const ctaText = signedIn ? 'Open GoldVault' : 'Login';

  return (
    <MarketRatesProvider>
    <div>
      <a
        href="#main"
        style={{
          display: 'inline-block', margin: '0.5rem 1.25rem 0', padding: '0.45rem 0.85rem',
          background: 'var(--gv-accent-soft)', borderRadius: 'var(--gv-radius)', fontWeight: 600,
        }}
      >
        Skip to content
      </a>

      <header className="gv-header">
        <span className="gv-brand">GoldVault</span>
        <nav aria-label="Landing" style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          <a href="#modules">Modules</a>
          <a href="#why">Why GoldVault</a>
          <a href="#plans">Plans</a>
          <a href="#trial">Free trial</a>
          <a href="#security">Security</a>
          <a href="#faq">FAQ</a>
        </nav>
        <span className="spacer" />
        <a
          href={ctaHref}
          className="gv-btn"
          style={{ width: 'auto', textDecoration: 'none', display: 'inline-block' }}
        >
          {ctaText}
        </a>
        <a href="#trial" className="gv-btn-secondary" style={{ textDecoration: 'none', display: 'inline-block' }}>
          Start free trial
        </a>
      </header>

      <main id="main">
        {/* Hero */}
        <div style={{ ...wrap, paddingTop: '2.5rem', paddingBottom: '1rem' }}>
          <div style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ flex: '0 1 17.5rem', minWidth: 'min(17.5rem, 100%)' }}>
              <MarketRatesCard />
            </div>
            <div style={{ flex: '1 1 24rem', minWidth: 'min(24rem, 100%)' }}>
              <h1 style={{ marginTop: 0, fontSize: 'clamp(1.7rem, 4vw, 2.6rem)', lineHeight: 1.2 }}>
                The complete jewellers&apos; business system — gold, cash, stock and staff, in one place.
              </h1>
              <p style={{ fontSize: '1.08rem' }}>
                Counter sales, gold cast, jewellery orders, workshop, payroll and party ledgers in one
                system, for one shop or many branches.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '1.25rem' }}>
                <a
                  href={ctaHref}
                  className="gv-btn"
                  style={{ width: 'auto', textDecoration: 'none', display: 'inline-block' }}
                >
                  {signedIn ? 'Open GoldVault' : 'Sign in'}
                </a>
                <a href="#plans" className="gv-btn-secondary" style={{ textDecoration: 'none', display: 'inline-block', padding: '0.55rem 1.05rem' }}>
                  See plans
                </a>
              </div>
            </div>
            <div className="gv-card" style={{ flex: '1 1 20rem', minWidth: 'min(20rem, 100%)' }} aria-label="Sample party position">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Party position</h2>
                <span className="gv-badge gv-badge-gold">Sample figures</span>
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
          </div>
        </div>

        {/* Promo video */}
        <div style={wrap}>
          <Section id="watch" title="See GoldVault in action">
            <div
              role="group"
              aria-label="Video language"
              style={{
                display: 'inline-flex',
                padding: '0.2rem',
                gap: '0.15rem',
                marginBottom: '0.7rem',
                background: 'var(--gv-surface-muted, #efe9da)',
                border: '1px solid var(--gv-border)',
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
                    padding: '0.28rem 0.85rem',
                    borderRadius: '999px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    lineHeight: 1.25,
                    transition: 'background 150ms ease, color 150ms ease, box-shadow 150ms ease',
                    background: videoLang === code ? 'var(--gv-accent)' : 'transparent',
                    color: videoLang === code ? 'var(--gv-on-accent)' : 'var(--gv-muted)',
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
              style={{ width: '100%', maxWidth: '60rem', display: 'block', borderRadius: '0.75rem', border: '1px solid var(--gv-line)', background: '#000' }}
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
          </Section>
        </div>

        {/* Trust strip */}
        <div style={wrap}>
          <Section id="why" title="Why GoldVault">
            <div className="gv-grid">
              <div className="gv-card gv-module">
                <h3>Exact gold accounting</h3>
                <p style={{ margin: 0 }}>1 tola = 11.664 g. Decimals, never floats.</p>
              </div>
              <div className="gv-card gv-module">
                <h3>Every transaction has a Return</h3>
                <p style={{ margin: 0 }}>Every document has a paired Return that reverses it exactly.</p>
              </div>
              <div className="gv-card gv-module">
                <h3>Complete audit log</h3>
                <p style={{ margin: 0 }}>Every change — who made it, when, and from which system.</p>
              </div>
              <div className="gv-card gv-module">
                <h3>Backups</h3>
                <p style={{ margin: 0 }}>Nightly backups with point-in-time recovery.</p>
              </div>
            </div>
          </Section>

          {/* Modules */}
          <Section id="modules" title="Modules">
            <div className="gv-grid">
              <CardList
                title="Counter & Sales"
                items={[
                  'Ready-made tag sales — a tag can never sell twice',
                  'Multiple cash counters per branch, with counted open/close and manager verification',
                  'Old Gold Purchase',
                ]}
              />
              <CardList
                title="Gold Work"
                items={[
                  'Gold/Cash Receive & Payment, with conversion',
                  'Gold Cast',
                  'Gold Cast Jewellery',
                  'Jewellery Order',
                  'Jewellery Receive',
                  'Melting & Refining',
                  'Gold & Stock Conversions',
                ]}
              />
              <CardList
                title="Workshop & Repairs"
                items={[
                  'Karigar job cards, with partial returns',
                  'Wastage/loss settled only by an authorised decision',
                  'Repair jobs, with intake photo and ready notifications',
                ]}
              />
              <CardList
                title="Parties & Stock"
                items={[
                  'One unified Party master — customer, supplier, refiner and bullion dealer in one record, with dual gold + cash balances',
                  'Products, categories and tagged stock',
                  'Inter-branch transfers',
                  'Opening balances & stock',
                ]}
              />
              <CardList
                title="People"
                items={[
                  'Employees and salary history',
                  'Attendance — manual entry and biometric import',
                  'Advances and bonuses',
                  'Monthly payroll',
                ]}
              />
              <CardList
                title="Business"
                items={[
                  'Reports and party ledgers',
                  'Per-company print templates',
                  'Photos & attachments',
                  'CRM reminders',
                  'Design-card sharing between shops',
                ]}
              />
            </div>
          </Section>

          {/* How it works */}
          <Section id="how" title="How it works">
            <div className="gv-grid">
              <div className="gv-card gv-module">
                <h3>1. Your company is set up</h3>
                <p style={{ margin: 0 }}>Your company and first branch are created for you.</p>
              </div>
              <div className="gv-card gv-module">
                <h3>2. Pick a plan</h3>
                <p style={{ margin: 0 }}>Your modules switch on at once.</p>
              </div>
              <div className="gv-card gv-module">
                <h3>3. Start at the counter</h3>
                <p style={{ margin: 0 }}>Staff sign in with their own roles and start at the counter.</p>
              </div>
            </div>
          </Section>

          {/* Plans */}
          <Section id="plans" title="Subscription plans">
            <div className="gv-card" style={{ background: 'var(--gv-accent-soft)', marginBottom: '1rem' }}>
              <h3 style={{ marginTop: 0 }}>Trial — 14 days free</h3>
              <p style={{ margin: 0 }}>Branch limit and employee limit set by the plan. Modules included from one shared module list.</p>
            </div>
            <div className="gv-grid">
              {['1 Month', '2 Months', '6 Months', '12 Months'].map((label) => (
                <div key={label} className="gv-card gv-module">
                  <h3>{label}</h3>
                  <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                    <li>Duration: {label.toLowerCase()}</li>
                    <li>Branch limit set by the plan</li>
                    <li>Employee limit set by the plan</li>
                    <li>Modules included from one shared module list</li>
                  </ul>
                </div>
              ))}
            </div>
            <ul style={{ marginTop: '1.25rem', paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              <li>7-day grace period after expiry — data stays intact and exportable.</li>
              <li>Renewal extends from your current expiry — early payment is never lost.</li>
              <li>Upgrades apply immediately, pro-rata.</li>
              <li>Downgrades apply from the next period.</li>
              <li>Pay by cash, bank transfer, JazzCash or EasyPaisa, with payment evidence uploaded.</li>
              <li>An invoice for every period.</li>
            </ul>
          </Section>

          {/* Security */}
          <Section id="security" title="Security">
            <div className="gv-card">
              <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                <li>Authenticator (TOTP) two-factor — mandatory for SaaS Admin and Owner/Manager.</li>
                <li>Sign-in locks for 30 minutes after 10 failed attempts.</li>
                <li>Every sign-in logged, with IP and device.</li>
                <li>Append-only audit log — no role can edit or delete entries.</li>
                <li>Each company&apos;s data is isolated from every other company.</li>
                <li>Sessions can be viewed and revoked.</li>
              </ul>
            </div>
          </Section>

          {/* Trial request */}
          <Section id="trial" title="Start your free trial">
            <p style={{ maxWidth: '44rem' }}>
              Tell us about your shop and our team will contact you to set up your trial company.
              You keep the same company if you subscribe later — your data, stock and balances carry over.
            </p>
            <TrialForm />
          </Section>

          {/* Recovery */}
          <Section id="recovery" title="Locked out?">
            <div className="gv-grid">
              <div className="gv-card gv-module">
                <h3>Authenticator recovery codes</h3>
                <p><a href="/forgot-password">Use a recovery code</a></p>
              </div>
              <div className="gv-card gv-module">
                <h3>Staff password reset</h3>
                <p><a href="/forgot-password">Ask your Company Admin</a></p>
              </div>
              <div className="gv-card gv-module">
                <h3>Owner account reset</h3>
                <p><a href="/forgot-password">Ask the SaaS Admin</a></p>
              </div>
            </div>
            <p style={{ marginTop: '1rem' }}>
              <a href={ctaHref} className="gv-btn" style={{ width: 'auto', textDecoration: 'none', display: 'inline-block' }}>
                {ctaText}
              </a>
            </p>
          </Section>

          {/* Rates details — opened from the compact card at the top */}
          <div>
            <MarketRatesDetails />
          </div>

          {/* FAQ */}
          <Section id="faq" title="FAQ">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {[
                ['Can I run more than one branch?', 'Yes — branches up to your plan limit, each with its own counters and staff.'],
                ['Can I run more than one counter in a branch?', 'Yes.'],
                ['What happens when my subscription expires?', 'A 7-day grace period, then operations pause. Your data stays intact and exportable.'],
                ['Can a customer also be my supplier?', 'Yes — one Party record carries both roles, and one gold and one cash balance.'],
                ['Does every sale or purchase have a return?', 'Yes — every document type has a paired Return that reverses the original exactly.'],
              ].map(([q, a]) => (
                <details key={q} className="gv-card">
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{q}</summary>
                  <p style={{ marginBottom: 0 }}>{a}</p>
                </details>
              ))}
            </div>
          </Section>

          {/* Final CTA */}
          <section style={{ ...sectionPad, paddingBottom: '2.5rem' }} aria-label="Get started">
            <div className="gv-card" style={{ background: 'var(--gv-accent-soft)', textAlign: 'center', padding: '2rem 1rem' }}>
              <h2 style={{ marginTop: 0 }}>Run your whole jewellery business in GoldVault.</h2>
              <a href={ctaHref} className="gv-btn" style={{ width: 'auto', textDecoration: 'none', display: 'inline-block' }}>
                {ctaText}
              </a>
            </div>
          </section>
        </div>
      </main>

      <footer style={{ borderTop: '1px solid var(--gv-line)', background: 'var(--gv-surface)' }}>
        <div style={{ ...wrap, paddingTop: '1.25rem', paddingBottom: '1.25rem', display: 'flex', gap: '1.25rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontWeight: 700, color: 'var(--gv-accent-strong)' }}>GoldVault</span>
          <a href={ctaHref}>Login</a>
          <a href="/forgot-password">Forgot password</a>
          <a href="#plans">Plans</a>
        </div>
      </footer>
    </div>
    </MarketRatesProvider>
  );
}
