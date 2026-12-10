'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_COLORS, ActionButton, ActionStack, ConfirmAction, DetailsRow, IconCheck, IconEye, IconRestore,
  IconTrash, ListEmpty, ListLoading, ToneBadge, useEscapeClose,
} from '@/components/record-actions';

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

function CardPhoto({ productId, hasPhoto, thumb = false }: { productId: string; hasPhoto: boolean; thumb?: boolean }) {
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
    width: thumb ? '4rem' : '100%', height: thumb ? '4rem' : '9rem', objectFit: 'cover',
    borderRadius: 'var(--gv-radius)', border: '1px solid var(--gv-line)', background: 'var(--gv-bg)',
    flex: '0 0 auto',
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
  const [tab, setTab] = useState<RecordTabKey>('existing');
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
  const [detailsId, setDetailsId] = useState<string | null>(null);
  // Rule 14: share / stop-sharing confirmations open in the pop-up window.
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string; impact: React.ReactNode; confirmLabel: string; busyLabel: string;
    confirmColor: string; run: () => void;
  } | null>(null);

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

  function confirmApplyFlag(shared: boolean) {
    if (!flagProduct) { setError('Choose a product first.'); return; }
    if (!flagWithin && !flagCross) { setError('Tick at least one sharing scope.'); return; }
    const productName = products.find((p) => p.id === flagProduct)?.name ?? 'This design';
    const scopes = [flagWithin ? 'within my company' : null, flagCross ? 'across companies' : null].filter(Boolean).join(' and ');
    setPendingConfirm({
      title: shared ? 'Share this design?' : 'Stop sharing this design?',
      impact: shared
        ? `“${productName}” will be shared ${scopes}${flagCategory ? ` under library category “${flagCategory}”` : ''}.`
        : `“${productName}” will stop being shared ${scopes}.`,
      confirmLabel: shared ? 'Share design' : 'Stop sharing',
      busyLabel: 'Working…',
      confirmColor: shared ? ACTION_COLORS.positive : ACTION_COLORS.delete,
      run: () => void applyFlag(shared),
    });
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
      setNotice(`Imported “${card.name}” from ${res.source ?? card.source_company_name}.`);
    } catch (err: any) { setError(err.message); } finally { setBusyCardId(null); }
  }

  const ownCards = (cards ?? []).filter((c) => myCompanyId && c.company_id === myCompanyId);
  const crossCards = (cards ?? []).filter((c) => myCompanyId && c.company_id !== myCompanyId);
  const cardText = (c: Card) => [
    c.name, c.category ?? '', c.source_company_name, c.waste ?? '', c.impurity ?? '', c.per_gram_lab ?? '',
  ].join(' ');
  const ownPager = useRecordPager(ownCards, cardText);
  const crossPager = useRecordPager(crossCards, cardText);
  useEscapeClose(detailsId !== null, () => setDetailsId(null));
  const categories = Array.from(new Set((cards ?? []).map((c) => c.category).filter(Boolean) as string[])).sort();

  function cardTable(list: Card[], own: boolean) {
    return (
      <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead>
            <tr><th>Design</th><th>Status</th><th>Category</th><th className="gv-num">Wastage</th><th className="gv-num">Impurity</th><th className="gv-num">Labour /g</th><th>Action</th></tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <Fragment key={c.id}>
                <tr>
                  <td>
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      <CardPhoto productId={c.id} hasPhoto={!!c.photo_attachment_id} thumb />
                      <span>
                        <strong>{c.name}</strong>
                        <br />
                        <span className="gv-muted">{own ? 'Your company' : `by ${c.source_company_name}`}</span>
                      </span>
                    </div>
                  </td>
                  <td>
                    <ToneBadge tone="ok">{own ? 'Shared by you' : 'Shared with you'}</ToneBadge>
                    {c.share_watermark && <><br /><span className="gv-muted">Watermarked</span></>}
                  </td>
                  <td>{c.category ?? 'Uncategorised'}</td>
                  <td className="gv-num">{c.waste ?? '—'}</td>
                  <td className="gv-num">{c.impurity ?? '—'}</td>
                  <td className="gv-num">{c.per_gram_lab ?? '—'}</td>
                  <td>
                    <ActionStack>
                      <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === c.id ? null : c.id)}>
                        <IconEye />
                        {detailsId === c.id ? 'Close' : 'Details'}
                      </ActionButton>
                      {own ? (
                        <>
                          <ActionButton color={ACTION_COLORS.positive} disabled={busyCardId === c.id} onClick={() => setPendingConfirm({
                            title: 'Share across companies?',
                            impact: `“${c.name}”${c.category ? ` (${c.category})` : ''} will be flagged for cross-company sharing — other companies with a receive-in grant can see the design card (photo and design details, never prices or stock) while your cross-company switch and the operator's share-out grant are in force.`,
                            confirmLabel: 'Share across companies',
                            busyLabel: 'Working…',
                            confirmColor: ACTION_COLORS.positive,
                            run: () => void cardFlag(c, 'cross', true),
                          })}>
                            <IconCheck />
                            Share across companies
                          </ActionButton>
                          <ActionButton color={ACTION_COLORS.modify} disabled={busyCardId === c.id} onClick={() => setPendingConfirm({
                            title: 'Stop cross-company sharing?',
                            impact: `“${c.name}”${c.category ? ` (${c.category})` : ''} will no longer be shared across companies. Sharing within your company is unchanged.`,
                            confirmLabel: 'Stop cross-company',
                            busyLabel: 'Working…',
                            confirmColor: ACTION_COLORS.modify,
                            run: () => void cardFlag(c, 'cross', false),
                          })}>
                            <IconTrash />
                            Stop cross-company
                          </ActionButton>
                          <ActionButton color={ACTION_COLORS.delete} disabled={busyCardId === c.id} onClick={() => setPendingConfirm({
                            title: 'Stop sharing in company?',
                            impact: `“${c.name}”${c.category ? ` (${c.category})` : ''} will no longer be shared within your company and leaves the design library.`,
                            confirmLabel: 'Stop sharing in company',
                            busyLabel: 'Working…',
                            confirmColor: ACTION_COLORS.delete,
                            run: () => void cardFlag(c, 'within', false),
                          })}>
                            <IconTrash />
                            Stop sharing in company
                          </ActionButton>
                        </>
                      ) : (
                        <ActionButton color={ACTION_COLORS.positive} disabled={busyCardId === c.id} onClick={() => void importCard(c)}>
                          <IconRestore />
                          {busyCardId === c.id ? 'Importing…' : 'Import to my catalogue'}
                        </ActionButton>
                      )}
                    </ActionStack>
                  </td>
                </tr>
                {detailsId === c.id && (
                  <DetailsRow colSpan={7}>
                    <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'start' }}>
                      <div style={{ flex: '0 1 16rem', minWidth: 'min(16rem, 100%)' }}>
                        <CardPhoto productId={c.id} hasPhoto={!!c.photo_attachment_id} />
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', flex: '1 1 16rem' }}>
                        <span><span className="gv-muted">Design: </span>{c.name}</span>
                        <span><span className="gv-muted">Source: </span>{own ? 'Your company' : c.source_company_name}</span>
                        <span><span className="gv-muted">Category: </span>{c.category ?? 'Uncategorised'}</span>
                        <span><span className="gv-muted">Wastage: </span>{c.waste ?? '—'}</span>
                        <span><span className="gv-muted">Impurity: </span>{c.impurity ?? '—'}</span>
                        <span><span className="gv-muted">Labour /g: </span>{c.per_gram_lab ?? '—'}</span>
                        {c.share_watermark && <span><span className="gv-muted">Watermark: </span>On</span>}
                      </div>
                    </div>
                  </DetailsRow>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Design library</h1>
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
              </div>
            ))}
            <button className="gv-btn" type="submit" disabled={setBusy} style={{ width: 'auto', marginTop: '0.5rem' }}>
              {setBusy ? 'Saving…' : 'Save settings'}
            </button>
          </form>
        )}
      </div>

      <RecordTabs
        createLabel="Create New Shared Design"
        existingLabel={`Existing Designs${cards ? ` (${cards.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {/* ---------- Flag a design ---------- */}
      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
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
          <button className="gv-btn" type="button" disabled={flagBusy} style={{ width: 'auto' }} onClick={() => confirmApplyFlag(true)}>
            {flagBusy ? 'Working…' : 'Share design'}
          </button>
          <button className="gv-btn-secondary" type="button" disabled={flagBusy} onClick={() => confirmApplyFlag(false)}>
            Stop sharing
          </button>
        </div>
      </div>

      )}

      {/* ---------- Library ---------- */}
      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 style={{ margin: 0 }}>Existing designs</h3>
        <span style={{ flex: 1 }} />
        <div className="gv-field" style={{ marginBottom: 0, width: '14rem' }}>
          <label>Category</label>
          <select style={selectStyle} value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setCards(null); loadLibrary(e.target.value); }}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>

      <h2>Your company&apos;s shared designs</h2>
      {!cards && <ListLoading />}
      {cards && ownCards.length === 0 && (
        <ListEmpty>No designs shared yet.</ListEmpty>
      )}
      {cards && ownCards.length > 0 && (
        <>
          <RecordPagerBar pager={ownPager} noun="designs" />
          {cardTable(ownPager.pageRows, true)}
        </>
      )}

      <h2 style={{ marginTop: '2rem' }}>Designs from other companies</h2>
      {cards && crossCards.length === 0 && (
        <ListEmpty>Nothing here yet.</ListEmpty>
      )}
      {cards && crossCards.length > 0 && (
        <>
          <RecordPagerBar pager={crossPager} noun="designs" />
          {cardTable(crossPager.pageRows, false)}
        </>
      )}
      </>
      )}

      {pendingConfirm && (
        <ConfirmAction
          title={pendingConfirm.title}
          impact={pendingConfirm.impact}
          confirmLabel={pendingConfirm.confirmLabel}
          busyLabel={pendingConfirm.busyLabel}
          confirmColor={pendingConfirm.confirmColor}
          busy={flagBusy || busyCardId !== null}
          onConfirm={() => { const run = pendingConfirm.run; setPendingConfirm(null); run(); }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
