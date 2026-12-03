'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';

// Design Library — product picture sharing (spec 9.10). A design card is a
// product plus its photos and design details (wastage, impurity, labour) —
// never prices, never stock. Within the company, sharing is the company's
// own switch. Between companies, four things must all line up: the design
// is flagged for cross-company sharing, the owner's cross-company switch is
// on, the GoldVault operator has granted the owner "share-out", and the
// viewing company holds a "receive-in" grant. Importing creates an
// independent copy in your own catalogue, with the source kept on record.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
const selectStyle: React.CSSProperties = {
  padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
  fontSize: '1rem', width: '100%', background: 'var(--gv-surface)',
};

interface Settings { share_within_company: boolean; share_cross_company: boolean; share_watermark: boolean }
interface Card {
  id: string; company_id: string; name: string; category: string | null;
  waste: string | null; impurity: string | null; per_gram_lab: string | null;
  source_company_name: string; share_watermark: boolean; photo_attachment_id: string | null;
}
interface Product { id: string; name: string; sku: string | null }

function CardPhoto({ productId, hasPhoto }: { productId: string; hasPhoto: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!hasPhoto) return;
    let live = true;
    let obj: string | null = null;
    (async () => {
      try {
        const res = await fetch(`${API_URL}/api/sharing/library/${productId}/photo`, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!res.ok) throw new Error('photo failed');
        const blob = await res.blob();
        obj = URL.createObjectURL(blob);
        if (live) setUrl(obj); else URL.revokeObjectURL(obj);
      } catch { if (live) setFailed(true); }
    })();
    return () => { live = false; if (obj) URL.revokeObjectURL(obj); };
  }, [productId, hasPhoto]);

  const box: React.CSSProperties = {
    width: '100%', height: '9rem', objectFit: 'cover', borderRadius: 'var(--gv-radius)',
    border: '1px solid var(--gv-line)', background: 'var(--gv-bg)',
  };
  if (!hasPhoto) {
    return <div style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'center' }} className="gv-muted">No photo</div>;
  }
  if (failed) {
    return <div style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'center' }} className="gv-muted">Photo unavailable</div>;
  }
  if (!url) {
    return <div style={{ ...box, display: 'flex', alignItems: 'center', justifyContent: 'center' }} className="gv-muted">Loading photo…</div>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" style={box} />;
}

export default function SharingPage() {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [myCompanyId, setMyCompanyId] = useState<string | null>(null);

  // Settings
  const [settings, setSettings] = useState<Settings | null>(null);
  const [setBusy, setSetBusy] = useState(false);

  // Flag form
  const [products, setProducts] = useState<Product[]>([]);
  const [flagProduct, setFlagProduct] = useState('');
  const [flagCategory, setFlagCategory] = useState('');
  const [flagWithin, setFlagWithin] = useState(true);
  const [flagCross, setFlagCross] = useState(false);
  const [flagBusy, setFlagBusy] = useState(false);

  // Library
  const [cards, setCards] = useState<Card[] | null>(null);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try { setSettings(await api<Settings>('/sharing/settings')); } catch (err: any) { setError(err.message); }
  }, []);
  const loadLibrary = useCallback(async (category = '') => {
    try {
      setCards(await api<Card[]>(`/sharing/library${category ? `?category=${encodeURIComponent(category)}` : ''}`));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => {
    loadSettings(); loadLibrary();
    (async () => {
      try {
        const profile = await api<any>('/company/profile');
        setMyCompanyId(profile.company?.id ?? null);
      } catch { /* own/cross split falls back to showing all cards together */ }
      try {
        setProducts(await api<Product[]>('/products?limit=200'));
      } catch { /* flag form simply stays empty */ }
    })();
  }, [loadSettings, loadLibrary]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSetBusy(true); setError(''); setNotice('');
    try {
      const saved = await api<Settings>('/sharing/settings', {
        method: 'POST',
        body: JSON.stringify({
          shareWithinCompany: settings.share_within_company,
          shareCrossCompany: settings.share_cross_company,
          shareWatermark: settings.share_watermark,
        }),
      });
      setSettings(saved);
      setNotice('Sharing settings saved.');
      loadLibrary(categoryFilter);
    } catch (err: any) { setError(err.message); } finally { setSetBusy(false); }
  }

  async function applyFlag(shared: boolean) {
    if (!flagProduct) { setError('Choose a product first.'); return; }
    if (!flagWithin && !flagCross) { setError('Tick at least one sharing scope.'); return; }
    setFlagBusy(true); setError(''); setNotice('');
    try {
      if (flagWithin) {
        await api('/sharing/flag', {
          method: 'POST',
          body: JSON.stringify({ productId: flagProduct, scope: 'within', shared, category: flagCategory || undefined }),
        });
      }
      if (flagCross) {
        await api('/sharing/flag', {
          method: 'POST',
          body: JSON.stringify({ productId: flagProduct, scope: 'cross', shared, category: flagCategory || undefined }),
        });
      }
      setNotice(shared ? 'Design card sharing updated.' : 'Design card removed from sharing.');
      loadLibrary(categoryFilter);
    } catch (err: any) { setError(err.message); } finally { setFlagBusy(false); }
  }

  async function cardFlag(card: Card, scope: 'within' | 'cross', shared: boolean) {
    setBusyCardId(card.id); setError(''); setNotice('');
    try {
      await api('/sharing/flag', { method: 'POST', body: JSON.stringify({ productId: card.id, scope, shared }) });
      setNotice(shared
        ? `“${card.name}” is now also flagged for cross-company sharing.`
        : `“${card.name}” is no longer shared${scope === 'within' ? ' within the company' : ' across companies'}.`);
      loadLibrary(categoryFilter);
    } catch (err: any) { setError(err.message); } finally { setBusyCardId(null); }
  }

  async function importCard(card: Card) {
    setBusyCardId(card.id); setError(''); setNotice('');
    try {
      const res = await api<any>('/sharing/import', { method: 'POST', body: JSON.stringify({ productId: card.id }) });
      setNotice(`Imported “${card.name}” from ${res.source ?? card.source_company_name} — it is now your own product in Products, with the source kept on its record.`);
    } catch (err: any) { setError(err.message); } finally { setBusyCardId(null); }
  }

  const ownCards = (cards ?? []).filter((c) => myCompanyId && c.company_id === myCompanyId);
  const crossCards = (cards ?? []).filter((c) => myCompanyId && c.company_id !== myCompanyId);
  const categories = Array.from(new Set((cards ?? []).map((c) => c.category).filter(Boolean) as string[])).sort();

  function cardGrid(list: Card[], own: boolean) {
    return (
      <div className="gv-grid">
        {list.map((c) => (
          <div key={c.id} className="gv-card gv-module">
            <CardPhoto productId={c.id} hasPhoto={!!c.photo_attachment_id} />
            <h3 style={{ marginTop: '0.6rem' }}>{c.name}</h3>
            <p className="gv-muted" style={{ margin: '0 0 0.35rem' }}>
              {c.category ?? 'Uncategorised'}{own ? '' : <> · by {c.source_company_name}</>}
            </p>
            <p style={{ margin: '0 0 0.6rem', fontSize: '0.9rem' }}>
              Wastage {c.waste ?? '—'} · Impurity {c.impurity ?? '—'} · Labour/g {c.per_gram_lab ?? '—'}
            </p>
            {own ? (
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <button className="gv-btn-secondary" disabled={busyCardId === c.id} onClick={() => cardFlag(c, 'within', false)}>
                  Stop sharing in company
                </button>
                <button className="gv-btn-secondary" disabled={busyCardId === c.id} onClick={() => cardFlag(c, 'cross', true)}>
                  Share across companies
                </button>
                <button className="gv-btn-secondary" disabled={busyCardId === c.id} onClick={() => cardFlag(c, 'cross', false)}>
                  Stop cross-company
                </button>
              </div>
            ) : (
              <button className="gv-btn-secondary" disabled={busyCardId === c.id} onClick={() => importCard(c)}>
                {busyCardId === c.id ? 'Importing…' : 'Import to my catalogue'}
              </button>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Design library</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Share product designs — photo, category and making details — with your own branches and, when the
        GoldVault operator has granted it, with other jewellers. Prices and stock are never part of a design card.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- Settings ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Sharing settings (this company)</h3>
        {!settings && <p className="gv-muted">Loading…</p>}
        {settings && (
          <form onSubmit={saveSettings}>
            {([
              ['share_within_company', 'Share designs within my company', 'Branches of this company can see each other’s flagged designs.'],
              ['share_cross_company', 'Allow my flagged designs to go to other companies', 'Only designs you also flag “across companies”, and only while the operator’s share-out grant is in force.'],
              ['share_watermark', 'Watermark my shared designs', 'Your company name travels with the photo as its source mark.'],
            ] as const).map(([key, label, help]) => (
              <div key={key} style={{ marginBottom: '0.6rem' }}>
                <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                  <input type="checkbox" checked={settings[key]}
                    onChange={(e) => setSettings((s) => (s ? { ...s, [key]: e.target.checked } : s))} /> {label}
                </label>
                <div className="gv-muted" style={{ fontSize: '0.875rem', marginLeft: '1.4rem' }}>{help}</div>
              </div>
            ))}
            <button className="gv-btn" type="submit" disabled={setBusy} style={{ width: 'auto', marginTop: '0.5rem' }}>
              {setBusy ? 'Saving…' : 'Save settings'}
            </button>
          </form>
        )}
        <p className="gv-muted" style={{ marginBottom: 0 }}>
          Cross-company sharing also needs two platform grants set by the GoldVault operator — “share-out” for the
          company sending a design and “receive-in” for the company viewing it. Grant status is held by the operator
          and is not shown to company accounts; if another company&apos;s designs don&apos;t appear below, ask the
          operator to check the grants.
        </p>
      </div>

      {/* ---------- Flag a design ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Share one of your designs</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Product</label>
            <select style={selectStyle} value={flagProduct} onChange={(e) => setFlagProduct(e.target.value)}>
              <option value="">Choose a product…</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.sku ? ` (${p.sku})` : ''}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Library category (optional)</label>
            <input value={flagCategory} onChange={(e) => setFlagCategory(e.target.value)} placeholder="e.g. Bridal sets" />
          </div>
        </div>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={flagWithin} onChange={(e) => setFlagWithin(e.target.checked)} /> Within my company
          </label>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={flagCross} onChange={(e) => setFlagCross(e.target.checked)} /> Across companies
          </label>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button className="gv-btn" type="button" disabled={flagBusy} style={{ width: 'auto' }} onClick={() => applyFlag(true)}>
            {flagBusy ? 'Working…' : 'Share design'}
          </button>
          <button className="gv-btn-secondary" type="button" disabled={flagBusy} onClick={() => applyFlag(false)}>
            Stop sharing
          </button>
        </div>
        <p className="gv-muted" style={{ marginBottom: 0 }}>
          Add the product&apos;s photo in Products (attachments) first if you want the card to carry a picture —
          a card without a photo still shares its design details.
        </p>
      </div>

      {/* ---------- Library ---------- */}
      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div className="gv-field" style={{ marginBottom: 0, width: '14rem' }}>
          <label>Category</label>
          <select style={selectStyle} value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setCards(null); loadLibrary(e.target.value); }}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>

      <h2>Your company&apos;s shared designs</h2>
      {!cards && <p className="gv-muted">Loading the library…</p>}
      {cards && ownCards.length === 0 && (
        <p className="gv-muted">No designs are shared within your company yet — flag one above. (Products belong to the
          whole company, so this one library serves every branch.)</p>
      )}
      {cards && ownCards.length > 0 && cardGrid(ownCards, true)}

      <h2 style={{ marginTop: '2rem' }}>Designs from other companies</h2>
      {cards && crossCards.length === 0 && (
        <p className="gv-muted">Nothing here yet. Another company&apos;s design appears when they flag it for
          cross-company sharing, their cross-company switch is on, and the operator&apos;s grants line up
          (their share-out + your receive-in).</p>
      )}
      {cards && crossCards.length > 0 && cardGrid(crossCards, false)}
      {cards && crossCards.length > 0 && (
        <p className="gv-muted">Importing copies the design and its photos into your own catalogue as an independent
          product — later changes to the original don&apos;t affect your copy, and the source company stays recorded on it.</p>
      )}
    </div>
  );
}
