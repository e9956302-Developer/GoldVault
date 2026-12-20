'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, getToken } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip, type SummaryItem } from '@/components/summary-strip';
import { EmployeeGuide, focusFirstField, useEnterNextField, useExistingShortcuts } from '@/components/employee-shortcuts';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DetailsDialog,
  ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';
import { SearchSelect } from '@/components/search-select';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Design Library — product picture sharing (spec 9.10). A design card is a
// product plus its photos and design details (wastage, impurity, labour) —
// never prices, never stock. Within the company, sharing is the company's
// own switch. Between companies, four things must all line up: the design
// is flagged for cross-company sharing, the owner's cross-company switch is
// on, the GoldVault operator has granted the owner "share-out", and the
// viewing company holds a "receive-in" grant. Importing creates an
// independent copy in your own catalogue, with the source kept on record.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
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
  // Last saved switches (settings above carries unsaved checkbox edits).
  const [savedSettings, setSavedSettings] = useState<Settings | null>(null);
  const [shareView, setShareView] = useState<'all' | 'own' | 'cross'>('all');
  const [setBusy, setSetBusy] = useState(false);

  // Flag form
  const [products, setProducts] = useState<Product[]>([]);
  const [flagProduct, setFlagProduct] = useState('');
  const [flagProductInvalid, setFlagProductInvalid] = useState(false);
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
    run: () => void;
  } | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const s = await api<Settings>('/sharing/settings');
      setSettings(s); setSavedSettings(s);
    } catch (err: any) { setError(err.message); }
  }, []);
  // Whole library loaded once; the category filter applies client-side so
  // the summary strip always shows whole-set totals (plan section 3).
  const loadLibrary = useCallback(async () => {
    try {
      setCards(await api<Card[]>('/sharing/library'));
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
        setProducts(await api<Product[]>('/products?picker=1&limit=200'));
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
      setSettings(saved); setSavedSettings(saved);
      setNotice('Sharing settings saved.');
      loadLibrary();
    } catch (err: any) { setError(err.message); } finally { setSetBusy(false); }
  }

  async function applyFlag(shared: boolean) {
    if (flagProductInvalid) { setError('Select a product from the list.'); return; }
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
      loadLibrary();
    } catch (err: any) { setError(err.message); } finally { setFlagBusy(false); }
  }

  function confirmApplyFlag(shared: boolean) {
    if (flagProductInvalid) { setError('Select a product from the list.'); return; }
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
      run: () => void applyFlag(shared),
    });
  }

  async function cardFlag(card: Card, scope: 'within' | 'cross', shared: boolean) {
    setBusyCardId(card.id); setError(''); setNotice('');
    try {
      await api('/sharing/flag', { method: 'POST', body: JSON.stringify({ productId: card.id, scope, shared }) });
      setDetailsId(null);
      setNotice(shared
        ? `“${card.name}” is now also flagged for cross-company sharing.`
        : `“${card.name}” is no longer shared${scope === 'within' ? ' within the company' : ' across companies'}.`);
      loadLibrary();
    } catch (err: any) { setError(err.message); } finally { setBusyCardId(null); }
  }

  async function importCard(card: Card) {
    setBusyCardId(card.id); setError(''); setNotice('');
    try {
      const res = await api<any>('/sharing/import', { method: 'POST', body: JSON.stringify({ productId: card.id }) });
      setDetailsId(null);
      setNotice(`Imported “${card.name}” from ${res.source ?? card.source_company_name}.`);
    } catch (err: any) { setError(err.message); } finally { setBusyCardId(null); }
  }

  const ownAll = (cards ?? []).filter((c) => myCompanyId && c.company_id === myCompanyId);
  const crossAll = (cards ?? []).filter((c) => myCompanyId && c.company_id !== myCompanyId);
  const cardsShown = categoryFilter ? (cards ?? []).filter((c) => c.category === categoryFilter) : (cards ?? []);
  const ownCards = cardsShown.filter((c) => myCompanyId && c.company_id === myCompanyId);
  const crossCards = cardsShown.filter((c) => myCompanyId && c.company_id !== myCompanyId);
  const cardText = (c: Card) => [
    c.name, c.category ?? '', c.source_company_name, c.waste ?? '', c.impurity ?? '', c.per_gram_lab ?? '',
  ].join(' ');
  const ownPager = useRecordPager(ownCards, cardText);
  const crossPager = useRecordPager(crossCards, cardText);
  const categories = Array.from(new Set((cards ?? []).map((c) => c.category).filter(Boolean) as string[])).sort();

  // Summary strip (plan sections 2-3): whole loaded library, switches as
  // last saved; own/cross cards filter the two lists below.
  const sharingSummaryItems: SummaryItem[] = [
    { label: 'Shared designs', value: cards?.length ?? 0, onClick: () => setShareView('all'), active: shareView === 'all' },
    { label: 'Shared by you', value: ownAll.length, tone: 'share', onClick: () => setShareView('own'), active: shareView === 'own' },
    { label: 'From other companies', value: crossAll.length, tone: 'importCatalogue', onClick: () => setShareView('cross'), active: shareView === 'cross' },
    { label: 'Within-company sharing', value: savedSettings ? (savedSettings.share_within_company ? 'On' : 'Off') : '—', tone: savedSettings?.share_within_company ? 'switchOn' : 'switchOff' },
    { label: 'Cross-company sharing', value: savedSettings ? (savedSettings.share_cross_company ? 'On' : 'Off') : '—', tone: savedSettings?.share_cross_company ? 'switchOn' : 'switchOff' },
  ];

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function cardActions(c: Card, own: boolean) {
    return own ? (
      <>
        <ActionButton action="share" disabled={busyCardId === c.id} onClick={() => setPendingConfirm({
          title: 'Share across companies?',
          impact: `“${c.name}”${c.category ? ` (${c.category})` : ''} will be flagged for cross-company sharing — other companies with a receive-in grant can see the design card (photo and design details, never prices or stock) while your cross-company switch and the operator's share-out grant are in force.`,
          confirmLabel: 'Share across companies',
          busyLabel: 'Working…',
          run: () => void cardFlag(c, 'cross', true),
        })}>
          Share across companies
        </ActionButton>
        <ActionButton action="stopSharing" disabled={busyCardId === c.id} onClick={() => setPendingConfirm({
          title: 'Stop cross-company sharing?',
          impact: `“${c.name}”${c.category ? ` (${c.category})` : ''} will no longer be shared across companies. Sharing within your company is unchanged.`,
          confirmLabel: 'Stop cross-company',
          busyLabel: 'Working…',
          run: () => void cardFlag(c, 'cross', false),
        })}>
          Stop cross-company
        </ActionButton>
        <ActionButton action="stopSharing" disabled={busyCardId === c.id} onClick={() => setPendingConfirm({
          title: 'Stop sharing in company?',
          impact: `“${c.name}”${c.category ? ` (${c.category})` : ''} will no longer be shared within your company and leaves the design library.`,
          confirmLabel: 'Stop sharing in company',
          busyLabel: 'Working…',
          run: () => void cardFlag(c, 'within', false),
        })}>
          Stop sharing in company
        </ActionButton>
      </>
    ) : (
      <ActionButton action="importCatalogue" disabled={busyCardId === c.id} onClick={() => void importCard(c)}>
        {busyCardId === c.id ? <><VaultWheel size="sm" /> Importing…</> : 'Import to my catalogue'}
      </ActionButton>
    );
  }

  const detailsCard = detailsId ? (cards ?? []).find((c) => c.id === detailsId) ?? null : null;
  const detailsOwn = detailsCard ? !!(myCompanyId && detailsCard.company_id === myCompanyId) : false;

  // Shortcut keys (owner scheme, 15 Dec 2026): Existing F2 = New
  // shared design + first field, F8 = search, Esc = clear search;
  // Create F2 = Share design (same confirmation as the button),
  // F8 = Product, Enter = next field, Esc = clear / back to Existing.
  const sharingHasSearch =
    (shareView !== 'cross' && ownCards.length > 0) ||
    (shareView !== 'own' && crossCards.length > 0);
  useExistingShortcuts({
    active: tab === 'existing',
    onNew: () => setTab('create'),
  });
  useEnterNextField(tab === 'create');
  usePageShortcuts({
    onSave: tab === 'create' ? () => confirmApplyFlag(true) : undefined,
    saveEnabled: !flagBusy,
    onF8: tab === 'create' ? focusFirstField : undefined,
    onEsc: tab === 'create'
      ? () => {
          if (flagProduct || flagCategory) { setFlagProduct(''); setFlagCategory(''); }
          else setTab('existing');
        }
      : undefined,
  });

  function cardTable(list: Card[], own: boolean) {
    return (
      <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead>
            <tr><th>Design</th><th>Status</th><th>Category</th><th className="gv-num">Wastage</th><th className="gv-num">Impurity</th><th className="gv-num">Labour /g</th><th>Action</th></tr>
          </thead>
          <tbody>
            {list.map((c) => (
                <tr key={c.id}>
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
                      <ActionButton action="details" onClick={() => setDetailsId(c.id)}>
                        Details
                      </ActionButton>
                      {cardActions(c, own)}
                    </ActionStack>
                  </td>
                </tr>

            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- Settings ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Sharing settings (this company)</h3>
        {!settings && <WaitState size="md" />}
        {settings && (
          <form noValidate onSubmit={saveSettings}>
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
              {setBusy ? <><VaultWheel size="sm" /> Saving…</> : 'Save settings'}
            </button>
          </form>
        )}
      </div>

      {tab === 'create'
        ? <EmployeeGuide mode="create" saveLabel="Share design" f8Label="Product" />
        : sharingHasSearch
          ? <EmployeeGuide mode="existing" />
          : <ShortcutStrip keys={[{ kbd: 'F2', label: 'New' }]} />}
      <RecordTabs
        createLabel="Create New Shared Design"
        existingLabel={`Existing Designs${cards ? ` (${cards.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {/* ---------- Flag a design ---------- */}
      {tab === 'create' && (
      <form noValidate className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}
        onSubmit={(e) => { e.preventDefault(); confirmApplyFlag(true); }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Product</label>
            <SearchSelect
              ariaLabel="Product"
              placeholder="Choose a product…"
              emptyText="No product found"
              value={flagProduct}
              options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
              onChange={setFlagProduct}
              onInvalidChange={setFlagProductInvalid}
            />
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
          <button className="gv-btn" type="submit" disabled={flagBusy} style={{ width: 'auto' }}>
            {flagBusy ? <><VaultWheel size="sm" /> Working…</> : 'Share design'}
          </button>
          <button className="gv-btn-secondary" type="button" disabled={flagBusy} onClick={() => confirmApplyFlag(false)}>
            Stop sharing
          </button>
        </div>
      </form>

      )}

      {/* ---------- Library ---------- */}
      {tab === 'existing' && (
      <>
      <SummaryStrip items={sharingSummaryItems} loading={cards === null || savedSettings === null || myCompanyId === null} />
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">Existing designs</h3>
        <span style={{ flex: 1 }} />
        <div className="gv-field" style={{ marginBottom: 0, width: '14rem' }}>
          <label>Category</label>
          <SearchSelect
            ariaLabel="Category"
            placeholder="All categories"
            emptyText="No category found"
            value={categoryFilter}
            options={categories.map((c) => ({ id: c, label: c, searchText: c }))}
            onChange={setCategoryFilter}
          />
        </div>
      </div>

      {shareView !== 'cross' && (<>
      <h2>Your company&apos;s shared designs</h2>
      {!cards && <ListLoading />}
      {cards && ownCards.length === 0 && (
        <ListEmpty>No designs shared yet.</ListEmpty>
      )}
      {cards && ownCards.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={ownPager} noun="designs" />
            </div>
          <ListExportButtons
            title="Your company's shared designs"
            rows={ownPager.filteredRows}
            criteria={[
              categoryFilter ? `Category: ${categoryFilter}` : '',
              ownPager.query.trim() ? `Search: "${ownPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Design', value: (c) => c.name, width: 32 },
              { header: 'Source', value: (c) => (c.company_id === myCompanyId ? 'Your company' : c.source_company_name), width: 26 },
              { header: 'Status', value: (c) => `${c.company_id === myCompanyId ? 'Shared by you' : 'Shared with you'}${c.share_watermark ? ' · Watermarked' : ''}`, width: 26 },
              { header: 'Category', value: (c) => c.category ?? 'Uncategorised', width: 22 },
              { header: 'Wastage', value: (c) => (c.waste == null ? null : Number(c.waste)), kind: 'decimal' },
              { header: 'Impurity', value: (c) => (c.impurity == null ? null : Number(c.impurity)), kind: 'decimal' },
              { header: 'Labour /g (Rs)', value: (c) => (c.per_gram_lab == null ? null : Number(c.per_gram_lab)), kind: 'money' },
            ]}
          />
          </div>
          {cardTable(ownPager.pageRows, true)}
        </>
      )}

      </>)}
      {shareView !== 'own' && (<>
      <h2 style={{ marginTop: '2rem' }}>Designs from other companies</h2>
      {cards && crossCards.length === 0 && (
        <ListEmpty>Nothing here yet.</ListEmpty>
      )}
      {cards && crossCards.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={crossPager} noun="designs" />
            </div>
          <ListExportButtons
            title="Designs from other companies"
            rows={crossPager.filteredRows}
            criteria={[
              categoryFilter ? `Category: ${categoryFilter}` : '',
              crossPager.query.trim() ? `Search: "${crossPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Design', value: (c) => c.name, width: 32 },
              { header: 'Source', value: (c) => (c.company_id === myCompanyId ? 'Your company' : c.source_company_name), width: 26 },
              { header: 'Status', value: (c) => `${c.company_id === myCompanyId ? 'Shared by you' : 'Shared with you'}${c.share_watermark ? ' · Watermarked' : ''}`, width: 26 },
              { header: 'Category', value: (c) => c.category ?? 'Uncategorised', width: 22 },
              { header: 'Wastage', value: (c) => (c.waste == null ? null : Number(c.waste)), kind: 'decimal' },
              { header: 'Impurity', value: (c) => (c.impurity == null ? null : Number(c.impurity)), kind: 'decimal' },
              { header: 'Labour /g (Rs)', value: (c) => (c.per_gram_lab == null ? null : Number(c.per_gram_lab)), kind: 'money' },
            ]}
          />
          </div>
          {cardTable(crossPager.pageRows, false)}
        </>
      )}
      </>)}
      </>
      )}

      {detailsCard && (
        <DetailsDialog
          title={detailsCard.name}
          badge={<ToneBadge tone="ok">{detailsOwn ? 'Shared by you' : 'Shared with you'}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={cardActions(detailsCard, detailsOwn)}
        >
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'start' }}>
            <div style={{ flex: '0 1 16rem', minWidth: 'min(16rem, 100%)' }}>
              <CardPhoto productId={detailsCard.id} hasPhoto={!!detailsCard.photo_attachment_id} />
            </div>
            <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', flex: '1 1 16rem' }}>
              <span><span className="gv-muted">Design: </span>{detailsCard.name}</span>
              <span><span className="gv-muted">Source: </span>{detailsOwn ? 'Your company' : detailsCard.source_company_name}</span>
              <span><span className="gv-muted">Category: </span>{detailsCard.category ?? 'Uncategorised'}</span>
              <span><span className="gv-muted">Wastage: </span>{detailsCard.waste ?? '—'}</span>
              <span><span className="gv-muted">Impurity: </span>{detailsCard.impurity ?? '—'}</span>
              <span><span className="gv-muted">Labour /g: </span>{detailsCard.per_gram_lab ?? '—'}</span>
              {detailsCard.share_watermark && <span><span className="gv-muted">Watermark: </span>On</span>}
            </div>
          </div>
        </DetailsDialog>
      )}

      {pendingConfirm && (
        <ConfirmAction
          title={pendingConfirm.title}
          impact={pendingConfirm.impact}
          confirmLabel={pendingConfirm.confirmLabel}
          busyLabel={pendingConfirm.busyLabel}
          busy={flagBusy || busyCardId !== null}
          onConfirm={() => { const run = pendingConfirm.run; setPendingConfirm(null); run(); }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
