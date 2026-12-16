'use client';
import { useCallback, useEffect, useState } from 'react';
import { ContactInput } from '@/components/contact-input';
import { contactFieldErrors } from '@/lib/contact';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip, type SummaryItem } from '@/components/summary-strip';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { EmployeeGuide, focusFirstField, useEnterNextField, useExistingShortcuts } from '@/components/employee-shortcuts';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DetailsDialog, IconCheck,
  ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

// CRM — Reminders & Messages (spec 9.9). Everything is generated from data
// the system already holds. Until the company connects its own WhatsApp/SMS
// provider, "sending" renders the message from the template, logs it on the
// customer's record and marks it 'queued' — never dropped. For WhatsApp the
// rendered text is also offered as a click-to-send link so staff can send it
// from their own WhatsApp right away.

const selectStyle: React.CSSProperties = {
  padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
  fontSize: '1rem', width: '100%', background: 'var(--gv-surface)',
};
const gridStyle: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))', gap: '0 1rem',
};

const TEMPLATE_KINDS: { key: string; label: string; help: string }[] = [
  { key: 'balance_followup', label: 'Balance follow-up', help: 'Sent from the follow-up worklist below to a party with an outstanding balance.' },
  { key: 'repair_ready', label: 'Repair ready', help: 'Sent when a repair job is ready for collection. {{doc_no}} is the job number.' },
  { key: 'order_ready', label: 'Order ready', help: 'Sent when a jewellery order is ready. {{doc_no}} is the order number. (Sent from the order screen.)' },
  { key: 'occasion', label: 'Birthday / anniversary greeting', help: 'Sent from the occasions list below. {{occasion}} is "birthday" or "anniversary".' },
  { key: 'owner_summary', label: 'Owner daily summary', help: 'The end-of-day figures message, sent from the summary panel below.' },
];
const CHANNELS = [
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'sms', label: 'SMS' },
  { key: 'email', label: 'Email' },
];

interface Template { id: string; kind: string; body: string; is_active: boolean; created_at: string }
interface Followup { id: string; name: string; mobile: string | null; gold_balance: string; amount_balance: string; last_movement: string | null }
interface Occasion { id: string; name: string; mobile: string | null; occasion: string }
interface Repair { id: string; company_doc_no: string | null; customer_name: string; item_description: string; promised_date: string | null }
interface LogRow { id: string; created_at: string; recipient: string; channel: string; template_kind: string; status: string; body: string }
interface Branch { id: string; name: string; code: string }
interface SentResult { body: string; waLink: string | null }

function fmtRs(v: any): string {
  return Number(v ?? 0).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function fmtDate(d: string | null): string {
  if (!d) return '—';
  return new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}
/** wa.me needs an international number: strip punctuation, and turn a local
 *  leading 0 into the 92 country code (the shop's customers are Pakistani). */
function waLink(mobile: string | null, text: string): string | null {
  if (!mobile) return null;
  let digits = mobile.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
  if (digits.length < 10) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function SentBox({ result }: { result: SentResult }) {
  return (
    <div style={{ border: '1px solid var(--gv-line)', borderLeft: '0.25rem solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginTop: '0.75rem' }}>
      <p style={{ margin: '0 0 0.35rem' }}><strong>Queued.</strong></p>
      <p style={{ margin: '0 0 0.35rem', whiteSpace: 'pre-wrap' }}>{result.body}</p>
      {result.waLink && (
        <p style={{ margin: 0 }}><a href={result.waLink} target="_blank" rel="noreferrer">Open in WhatsApp to send it yourself now →</a></p>
      )}
    </div>
  );
}

export default function CrmPage() {
  const pages = useCompanyPages();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Rule 14: template switch on/off and every message send confirm in
  // the pop-up window first.
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string; impact: React.ReactNode; confirmLabel: string; busyLabel: string;
    run: () => void;
  } | null>(null);
  const channelLabel = (key: string) => CHANNELS.find((c) => c.key === key)?.label ?? key;

  // Templates
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [tplKind, setTplKind] = useState('balance_followup');
  const [tplBody, setTplBody] = useState('');
  const [tplBusy, setTplBusy] = useState(false);
  const [tplTab, setTplTab] = useState<RecordTabKey>('existing');
  const [tplEditing, setTplEditing] = useState(false);
  const [tplDetailsId, setTplDetailsId] = useState<string | null>(null);

  // Follow-ups
  const [days, setDays] = useState('30');
  // Threshold the loaded follow-up list was actually fetched with (the
  // input may be edited before Refresh) — due/overdue derive from it.
  const [loadedDays, setLoadedDays] = useState(30);
  const [fuFilter, setFuFilter] = useState<'' | 'due' | 'overdue'>('');
  const [followups, setFollowups] = useState<Followup[] | null>(null);
  const [fuChannel, setFuChannel] = useState<Record<string, string>>({});
  const [fuBusyId, setFuBusyId] = useState<string | null>(null);
  const [fuSent, setFuSent] = useState<Record<string, SentResult>>({});

  // Occasions
  const [occDate, setOccDate] = useState(today());
  const [loadedOccDate, setLoadedOccDate] = useState(today());
  const [occasions, setOccasions] = useState<Occasion[] | null>(null);
  const [occChannel, setOccChannel] = useState<Record<string, string>>({});
  const [occBusyId, setOccBusyId] = useState<string | null>(null);
  const [occSent, setOccSent] = useState<Record<string, SentResult>>({});

  // Ready repairs
  const [repairs, setRepairs] = useState<Repair[] | null>(null);
  const [rpFilter, setRpFilter] = useState<'' | 'today' | 'overdue'>('');
  const [rpChannel, setRpChannel] = useState<Record<string, string>>({});
  const [rpBusyId, setRpBusyId] = useState<string | null>(null);
  const [rpSent, setRpSent] = useState<Record<string, SentResult>>({});

  // Owner summary
  const [branches, setBranches] = useState<Branch[]>([]);
  const [sumBranch, setSumBranch] = useState('');
  const [sumBranchInvalid, setSumBranchInvalid] = useState(false);
  const [sumDate, setSumDate] = useState(today());
  const [summary, setSummary] = useState<any | null>(null);
  const [sumBusy, setSumBusy] = useState(false);
  const [sumRecipient, setSumRecipient] = useState('');
  const [sumChannel, setSumChannel] = useState('whatsapp');
  const [sumSent, setSumSent] = useState<SentResult | null>(null);

  // Message log
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [logDetailsId, setLogDetailsId] = useState<string | null>(null);

  const toggleTemplate = async (t: Template) => {
    setTplBusy(true);
    try {
      await api(`/crm/templates/${t.id}/active`, { method: 'POST', body: JSON.stringify({ isActive: !t.is_active }) });
      setTplDetailsId(null);
      await loadTemplates();
    } catch (err: any) { setError(err.message); } finally { setTplBusy(false); }
  };
  const loadTemplates = useCallback(async () => {
    try { setTemplates(await api<Template[]>('/crm/templates')); } catch (err: any) { setError(err.message); }
  }, []);
  const loadLog = useCallback(async () => {
    try { setLog(await api<LogRow[]>('/crm/log')); } catch { /* log is a supporting view */ }
  }, []);
  const loadFollowups = useCallback(async (d: string) => {
    setLoadedDays(parseInt(d, 10) || 30);
    try { setFollowups(await api<Followup[]>(`/crm/followups?days=${encodeURIComponent(d || '30')}`)); }
    catch (err: any) { setError(err.message); }
  }, []);
  const loadOccasions = useCallback(async (date: string) => {
    setLoadedOccDate(date);
    try { setOccasions(await api<Occasion[]>(`/crm/occasions?date=${encodeURIComponent(date)}`)); }
    catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => {
    loadTemplates(); loadLog(); loadFollowups('30'); loadOccasions(today());
    (async () => {
      try {
        const ready = await api<Repair[]>('/repairs?status=ready');
        setRepairs(ready);
      } catch { setRepairs([]); }
      try {
        const profile = await api<any>('/company/profile');
        setBranches(profile.branches ?? []);
        if (profile.branches?.[0]) setSumBranch(profile.branches[0].id);
      } catch { /* summary panel reports its own errors on use */ }
    })();
  }, [loadTemplates, loadLog, loadFollowups, loadOccasions]);

  async function saveTemplate(e?: React.FormEvent) {
    e?.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e?.preventDefault();
    if (!tplBody.trim()) { setError('Enter the message text first.'); return; }
    setTplBusy(true); setError(''); setNotice('');
    try {
      await api('/crm/templates', { method: 'POST', body: JSON.stringify({ kind: tplKind, body: tplBody }) });
      setNotice('Template saved — this version is now the one in use for that message type.');
      setTplBody('');
      if (tplEditing) setTplTab('existing');
      setTplEditing(false);
      loadTemplates();
    } catch (err: any) { setError(err.message); } finally { setTplBusy(false); }
  }

  async function sendFollowup(f: Followup) {
    const channel = fuChannel[f.id] ?? 'whatsapp';
    setFuBusyId(f.id); setError('');
    try {
      const res = await api<any>('/crm/send', {
        method: 'POST',
        body: JSON.stringify({ partyId: f.id, channel, templateKind: 'balance_followup' }),
      });
      setFuSent((s) => ({ ...s, [f.id]: { body: res.body, waLink: channel === 'whatsapp' ? waLink(f.mobile, res.body) : null } }));
      loadLog();
    } catch (err: any) { setError(err.message); } finally { setFuBusyId(null); }
  }

  async function sendOccasion(o: Occasion, rowKey: string) {
    const channel = occChannel[rowKey] ?? 'whatsapp';
    setOccBusyId(rowKey); setError('');
    try {
      const res = await api<any>('/crm/send', {
        method: 'POST',
        body: JSON.stringify({ partyId: o.id, channel, templateKind: 'occasion', context: { occasion: o.occasion } }),
      });
      setOccSent((s) => ({ ...s, [rowKey]: { body: res.body, waLink: channel === 'whatsapp' ? waLink(o.mobile, res.body) : null } }));
      loadLog();
    } catch (err: any) { setError(err.message); } finally { setOccBusyId(null); }
  }

  async function sendReady(r: Repair) {
    const channel = rpChannel[r.id] ?? 'whatsapp';
    setRpBusyId(r.id); setError('');
    try {
      const res = await api<any>('/crm/notify-ready', {
        method: 'POST',
        body: JSON.stringify({ kind: 'repair', docId: r.id, channel }),
      });
      setRpSent((s) => ({ ...s, [r.id]: { body: res.body, waLink: null } }));
      loadLog();
    } catch (err: any) { setError(err.message); } finally { setRpBusyId(null); }
  }

  async function loadSummary() {
    if (sumBranchInvalid) { setError('Select a branch from the list.'); return; }
    if (!sumBranch) { setError('Choose a branch first.'); return; }
    setSumBusy(true); setError(''); setSumSent(null);
    try {
      setSummary(await api<any>(`/crm/owner-summary?branchId=${encodeURIComponent(sumBranch)}&date=${encodeURIComponent(sumDate)}`));
    } catch (err: any) { setError(err.message); } finally { setSumBusy(false); }
  }

  async function sendSummary() {
    if (sumBranchInvalid) { setError('Select a branch from the list.'); return; }
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
    if (!summary) return;
    setSumBusy(true); setError('');
    try {
      const res = await api<any>('/crm/send', {
        method: 'POST',
        body: JSON.stringify({
          recipient: sumRecipient, channel: sumChannel, templateKind: 'owner_summary',
          context: {
            date: sumDate,
            sales_count: summary.sales?.n, sales_amount: summary.sales?.amount,
            purchases_count: summary.purchases?.n, purchases_amount: summary.purchases?.amount,
            receipts_amount: summary.receipts?.amount_delta, payments_amount: summary.payments?.amount_delta,
            cash_in_hand: summary.cashInHand?.cash, gold_in_hand: summary.cashInHand?.gold,
          },
        }),
      });
      setSumSent({ body: res.body, waLink: sumChannel === 'whatsapp' ? waLink(sumRecipient, res.body) : null });
      loadLog();
    } catch (err: any) { setError(err.message); } finally { setSumBusy(false); }
  }

  const kindLabel = (k: string) => TEMPLATE_KINDS.find((t) => t.key === k)?.label ?? k;
  // The service always uses the newest active template of a kind — list order
  // is kind, then newest first, so the first active row per kind is the one
  // in use. Precomputed over the FULL list so paging cannot change it.
  const inUseIds = new Set<string>();
  {
    const seen = new Set<string>();
    for (const t of templates ?? []) {
      if (t.is_active && !seen.has(t.kind)) inUseIds.add(t.id);
      if (t.is_active) seen.add(t.kind);
    }
  }

  // Follow-ups carry no due-date field: a party falls due when its last
  // movement is exactly loadedDays old, and is overdue beyond that.
  const fuCutoff = (() => {
    const d = new Date(`${today()}T00:00:00`);
    d.setDate(d.getDate() - loadedDays);
    return d.toLocaleDateString('en-CA');
  })();
  const fuLastMovement = (f: Followup) => (f.last_movement ? String(f.last_movement).slice(0, 10) : null);
  const fuDueToday = (followups ?? []).filter((f) => fuLastMovement(f) === fuCutoff);
  const fuOverdue = (followups ?? []).filter((f) => { const m = fuLastMovement(f); return m !== null && m < fuCutoff; });
  const fuShown = fuFilter === 'due' ? fuDueToday : fuFilter === 'overdue' ? fuOverdue : (followups ?? []);
  const rpPromised = (r: Repair) => (r.promised_date ? String(r.promised_date).slice(0, 10) : null);
  const rpShown = rpFilter === 'today'
    ? (repairs ?? []).filter((r) => rpPromised(r) === today())
    : rpFilter === 'overdue'
      ? (repairs ?? []).filter((r) => { const p = rpPromised(r); return p !== null && p < today(); })
      : (repairs ?? []);

  const tplPager = useRecordPager(templates ?? [], (t) => [
    kindLabel(t.kind), t.body, t.is_active ? 'In use Active' : 'Off',
  ].join(' '));
  const fuPager = useRecordPager(fuShown, (f) => [
    f.name, f.mobile ?? '', f.gold_balance, f.amount_balance, fmtDate(f.last_movement),
  ].join(' '));
  const occPager = useRecordPager(occasions ?? [], (o) => [
    o.name, o.occasion === 'birthday' ? 'Birthday' : 'Anniversary', o.mobile ?? '',
  ].join(' '));
  const rpPager = useRecordPager(rpShown, (r) => [
    r.company_doc_no ?? '', r.customer_name, r.item_description, fmtDate(r.promised_date),
  ].join(' '));
  const logPager = useRecordPager(log ?? [], (m) => [
    m.recipient, m.channel, kindLabel(m.template_kind), m.status, m.body,
  ].join(' '));

  // Shortcut keys (owner scheme, 15 Dec 2026), bound to the templates
  // tab pair: Existing F2 = New template + first field, F8 = search,
  // Esc = clear search; Create F2 = Save template, F8 = first field,
  // Enter = next field, Esc = cancel edit / clear / back to Existing.
  const tplVisible = sectionVisible(pages, 'crm_reminders.message_templates');
  const crmHasSearch =
    (tplVisible && (templates?.length ?? 0) > 0) ||
    (sectionVisible(pages, 'crm_reminders.balance_followups') && (followups?.length ?? 0) > 0) ||
    (sectionVisible(pages, 'crm_reminders.occasions') && (occasions?.length ?? 0) > 0) ||
    (sectionVisible(pages, 'crm_reminders.ready_for_collection') && (repairs?.length ?? 0) > 0) ||
    (sectionVisible(pages, 'crm_reminders.message_log') && (log?.length ?? 0) > 0);
  useExistingShortcuts({
    active: tplVisible && tplTab === 'existing',
    onNew: () => { setTplEditing(false); setTplBody(''); setTplTab('create'); },
  });
  useEnterNextField(tplVisible && tplTab === 'create');
  usePageShortcuts({
    onSave: tplVisible && tplTab === 'create' ? () => void saveTemplate() : undefined,
    saveEnabled: !tplBusy,
    onF8: tplVisible && tplTab === 'create' ? focusFirstField : undefined,
    onEsc: tplVisible && tplTab === 'create'
      ? () => {
          if (tplEditing) { setTplBody(''); setTplEditing(false); setTplTab('existing'); }
          else if (tplBody) setTplBody('');
          else setTplTab('existing');
        }
      : undefined,
  });

  // Summary strips (plan sections 2-3), one per list, whole loaded set.
  // The message log loads the latest 100 rows, so its figures cover that
  // loaded set; "this week" is the last 7 days including today.
  const tplSummaryItems: SummaryItem[] = [
    { label: 'Templates', value: templates?.length ?? 0, onClick: () => tplPager.setQuery(''), active: tplPager.query === '' },
    { label: 'In use', value: inUseIds.size, tone: 'switchOn' },
    { label: 'Active', value: (templates ?? []).filter((t) => t.is_active).length, onClick: () => tplPager.setQuery('Active'), active: tplPager.query === 'Active' },
    { label: 'Off', value: (templates ?? []).filter((t) => !t.is_active).length, tone: 'switchOff', onClick: () => tplPager.setQuery('Off'), active: tplPager.query === 'Off' },
  ];
  const fuSummaryItems: SummaryItem[] = [
    { label: 'Parties to follow up', value: followups?.length ?? 0, onClick: () => setFuFilter(''), active: fuFilter === '' },
    { label: 'Due today', value: fuDueToday.length, onClick: () => setFuFilter('due'), active: fuFilter === 'due' },
    { label: 'Overdue', value: fuOverdue.length, tone: 'suspend', onClick: () => setFuFilter('overdue'), active: fuFilter === 'overdue' },
    { label: 'Without mobile', value: (followups ?? []).filter((f) => !f.mobile).length },
  ];
  const occSummaryItems: SummaryItem[] = [
    { label: 'Occasions', value: occasions?.length ?? 0, onClick: () => occPager.setQuery(''), active: occPager.query === '' },
    { label: 'Birthdays', value: (occasions ?? []).filter((o) => o.occasion === 'birthday').length, onClick: () => occPager.setQuery('Birthday'), active: occPager.query === 'Birthday' },
    { label: 'Anniversaries', value: (occasions ?? []).filter((o) => o.occasion !== 'birthday').length, onClick: () => occPager.setQuery('Anniversary'), active: occPager.query === 'Anniversary' },
    { label: 'Without mobile', value: (occasions ?? []).filter((o) => !o.mobile).length },
  ];
  const rpSummaryItems: SummaryItem[] = [
    { label: 'Ready for collection', value: repairs?.length ?? 0, onClick: () => setRpFilter(''), active: rpFilter === '' },
    { label: 'Promised today', value: (repairs ?? []).filter((r) => rpPromised(r) === today()).length, onClick: () => setRpFilter('today'), active: rpFilter === 'today' },
    { label: 'Overdue', value: (repairs ?? []).filter((r) => { const p = rpPromised(r); return p !== null && p < today(); }).length, tone: 'suspend', onClick: () => setRpFilter('overdue'), active: rpFilter === 'overdue' },
    { label: 'No promised date', value: (repairs ?? []).filter((r) => !r.promised_date).length },
  ];
  const logWeekStart = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 6); return d.getTime(); })();
  const logThisWeek = (log ?? []).filter((m) => new Date(m.created_at).getTime() >= logWeekStart);
  const logSummaryItems: SummaryItem[] = [
    { label: 'Messages queued', value: (log ?? []).filter((m) => m.status === 'queued').length, tone: 'sendMessage', onClick: () => logPager.setQuery('queued'), active: logPager.query === 'queued' },
    { label: 'Queued this week', value: logThisWeek.filter((m) => m.status === 'queued').length },
    { label: 'Sent this week', value: logThisWeek.filter((m) => m.status === 'sent').length, onClick: () => logPager.setQuery('sent'), active: logPager.query === 'sent' },
    { label: 'In message log', value: log?.length ?? 0, onClick: () => logPager.setQuery(''), active: logPager.query === '' },
  ];


  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function templateActions(t: Template) {
    const inUse = inUseIds.has(t.id);
    return (
      <>
        <ActionButton action="edit" onClick={() => { setTplDetailsId(null); setTplKind(t.kind); setTplBody(t.body); setTplEditing(true); setTplTab('create'); }}>
          Edit as new version
        </ActionButton>
        <ActionButton action={t.is_active ? 'switchOff' : 'switchOn'} disabled={tplBusy} onClick={() => setPendingConfirm({
          title: t.is_active ? 'Switch this template off?' : 'Switch this template on?',
          impact: t.is_active
            ? `${kindLabel(t.kind)} template saved ${new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}${inUse ? ' — this is the version currently in use; switching it off leaves the next active version, if any, in use' : ''}.`
            : `${kindLabel(t.kind)} template saved ${new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} becomes active; the newest active version of this type is the one in use.`,
          confirmLabel: t.is_active ? 'Switch off' : 'Switch on',
          busyLabel: 'Working…',
          run: () => void toggleTemplate(t),
        })}>
          <IconCheck />
          {t.is_active ? 'Switch off' : 'Switch on'}
        </ActionButton>
      </>
    );
  }

  const detailsTemplate = tplDetailsId ? (templates ?? []).find((t) => t.id === tplDetailsId) ?? null : null;
  const detailsLog = logDetailsId ? (log ?? []).find((m) => m.id === logDetailsId) ?? null : null;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- Templates ---------- */}
      {sectionVisible(pages, 'crm_reminders.message_templates') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Message templates</h3>
        {tplTab === 'create'
          ? <EmployeeGuide mode="create" saveLabel="Save template" />
          : crmHasSearch
            ? <EmployeeGuide mode="existing" />
            : <ShortcutStrip keys={[{ kbd: 'F2', label: 'New' }]} />}
        <RecordTabs
          createLabel={tplEditing ? 'Edit Message Template' : 'Create New Message Template'}
          existingLabel={`Existing Message Templates${templates ? ` (${templates.length})` : ''}`}
          active={tplTab}
          onChange={setTplTab}
        />
        {tplTab === 'create' && (
        <form onSubmit={saveTemplate}>
          <div style={gridStyle}>
            <div className="gv-field">
              <label>Message type</label>
              <select style={selectStyle} value={tplKind} onChange={(e) => setTplKind(e.target.value)}>
                {TEMPLATE_KINDS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
          </div>
          <div className="gv-field">
            <label>Message text</label>
            <textarea required rows={4} value={tplBody} onChange={(e) => setTplBody(e.target.value)}
              style={{ padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', fontSize: '1rem', width: '100%', fontFamily: 'inherit' }}
              placeholder="Assalam-o-Alaikum {{name}}, your balance with {{company_name}} is Rs {{amount_balance}} and {{gold_balance}} g gold. Please visit or call us. Thank you." />
          </div>
          <p className="gv-muted" style={{ marginTop: 0 }}>
            Placeholders: <code>{'{{company_name}}'}</code> · <code>{'{{name}}'}</code> ·{' '}
            <code>{'{{gold_balance}}'}</code> · <code>{'{{amount_balance}}'}</code> ·{' '}
            <code>{'{{doc_no}}'}</code> · <code>{'{{occasion}}'}</code> ·{' '}
            <code>{'{{date}}'}</code> · <code>{'{{sales_count}}'}</code> · <code>{'{{sales_amount}}'}</code> ·{' '}
            <code>{'{{purchases_count}}'}</code> · <code>{'{{purchases_amount}}'}</code> · <code>{'{{receipts_amount}}'}</code> ·{' '}
            <code>{'{{payments_amount}}'}</code> · <code>{'{{cash_in_hand}}'}</code> · <code>{'{{gold_in_hand}}'}</code> ·{' '}
            <code>{'{{#if field}} … {{/if}}'}</code>
          </p>
          <button className="gv-btn" type="submit" disabled={tplBusy} style={{ width: 'auto' }}>
            {tplBusy ? <><VaultWheel size="sm" /> Saving…</> : 'Save template'}
          </button>
          {tplEditing && (
            <button type="button" className="gv-btn-secondary" style={{ marginLeft: '0.5rem' }}
              onClick={() => { setTplBody(''); setTplEditing(false); setTplTab('existing'); }}>
              Cancel edit
            </button>
          )}
        </form>
        )}

        {tplTab === 'existing' && (
        <>
        <SummaryStrip items={tplSummaryItems} loading={templates === null} />
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 style={{ margin: 0 }}>Existing message templates</h3>
        </div>
        {!templates && <ListLoading />}
        {templates && templates.length === 0 && <ListEmpty>No templates yet.</ListEmpty>}
        {templates && templates.length > 0 && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={tplPager} noun="templates" />
            </div>
          <ListExportButtons
            title="Existing message templates"
            pageKey="crm_reminders.message_templates"
            rows={tplPager.filteredRows}
            criteria={tplPager.query.trim() ? `Search: "${tplPager.query.trim()}"` : undefined}
            columns={[
              { header: 'Type', value: (t) => kindLabel(t.kind), width: 32 },
              { header: 'Saved', value: (t) => t.created_at, kind: 'date' },
              { header: 'Status', value: (t) => (inUseIds.has(t.id) ? 'In use' : t.is_active ? 'Active' : 'Off') },
              { header: 'Text', value: (t) => t.body, width: 70 },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Type</th><th>Status</th><th>Text</th><th>Action</th></tr></thead>
            <tbody>
              {tplPager.pageRows.map((t) => {
                const inUse = inUseIds.has(t.id);
                return (
                    <tr key={t.id}>
                      <td>
                        <strong>{kindLabel(t.kind)}</strong>
                        <br />
                        <span className="gv-muted">Saved {new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                      </td>
                      <td>{inUse ? <ToneBadge tone="ok">In use</ToneBadge> : t.is_active ? <ToneBadge tone="muted">Active</ToneBadge> : <ToneBadge tone="muted">Off</ToneBadge>}</td>
                      <td style={{ whiteSpace: 'pre-wrap', maxWidth: '30rem' }}>{t.body}</td>
                      <td>
                        <ActionStack>
                          <ActionButton action="details" onClick={() => setTplDetailsId(t.id)}>
                            Details
                          </ActionButton>
                          {templateActions(t)}
                        </ActionStack>
                      </td>
                    </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          </>
        )}
        </>
        )}
      </div>

      {detailsTemplate && (
        <DetailsDialog
          title={kindLabel(detailsTemplate.kind)}
          badge={inUseIds.has(detailsTemplate.id) ? <ToneBadge tone="ok">In use</ToneBadge> : detailsTemplate.is_active ? <ToneBadge tone="muted">Active</ToneBadge> : <ToneBadge tone="muted">Off</ToneBadge>}
          onClose={() => setTplDetailsId(null)}
          actions={templateActions(detailsTemplate)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Type: </span>{kindLabel(detailsTemplate.kind)}</span>
            <span><span className="gv-muted">Saved: </span>{new Date(detailsTemplate.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            <span><span className="gv-muted">State: </span>{inUseIds.has(detailsTemplate.id) ? 'In use' : detailsTemplate.is_active ? 'Active' : 'Off'}</span>
          </div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '0.5rem 0 0' }}>{detailsTemplate.body}</p>
        </DetailsDialog>
      )}

      {/* ---------- Balance follow-ups ---------- */}
      </>)}
      {sectionVisible(pages, 'crm_reminders.balance_followups') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Balance follow-ups</h3>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <div className="gv-field" style={{ marginBottom: 0, width: '10rem' }}>
            <label>No movement for (days)</label>
            <NumericInput kind="count" label="No movement for (days)" min="1" value={days} onChange={(e) => setDays(e.target.value)} />
          </div>
          <button className="gv-btn-secondary" onClick={() => { setFollowups(null); setFuFilter(''); loadFollowups(days); }}>Refresh list</button>
        </div>
        <SummaryStrip items={fuSummaryItems} loading={followups === null} />
        {!followups && <ListLoading />}
        {followups && followups.length === 0 && <ListEmpty>Nobody to follow up.</ListEmpty>}
        {followups && followups.length > 0 && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={fuPager} noun="parties" />
            </div>
          <ListExportButtons
            title="Balance follow-ups"
            pageKey="crm_reminders.balance_followups"
            rows={fuPager.filteredRows}
            criteria={[
              `No movement for ${loadedDays} days`,
              fuFilter === 'due' ? 'Due today' : fuFilter === 'overdue' ? 'Overdue' : '',
              fuPager.query.trim() ? `Search: "${fuPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ')}
            columns={[
              { header: 'Party', value: (f) => f.name, width: 30 },
              { header: 'Mobile', value: (f) => f.mobile, width: 18 },
              { header: 'Gold (g)', value: (f) => Number(f.gold_balance), kind: 'gold', total: true },
              { header: 'Cash (Rs)', value: (f) => Number(f.amount_balance), kind: 'money', total: true },
              { header: 'Last movement', value: (f) => f.last_movement, kind: 'date' },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Party</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th><th>Last movement</th><th>Action</th></tr></thead>
              <tbody>
                {fuPager.pageRows.map((f) => (
                  <tr key={f.id}>
                    <td><strong>{f.name}</strong>{f.mobile ? <><br /><span className="gv-muted">{f.mobile}</span></> : null}</td>
                    <td className="gv-num">{Number(f.gold_balance).toFixed(3)}</td>
                    <td className="gv-num">{fmtRs(f.amount_balance)}</td>
                    <td>{fmtDate(f.last_movement)}</td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: 'min(12rem, 70vw)' }}>
                        <select style={selectStyle} value={fuChannel[f.id] ?? 'whatsapp'} aria-label="Channel"
                          onChange={(e) => setFuChannel((m) => ({ ...m, [f.id]: e.target.value }))}>
                          {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                        </select>
                        <ActionButton action="sendMessage" disabled={fuBusyId === f.id} onClick={() => setPendingConfirm({
                          title: 'Send this balance reminder?',
                          impact: `Balance follow-up to ${f.name}${f.mobile ? ` (${f.mobile})` : ''} by ${channelLabel(fuChannel[f.id] ?? 'whatsapp')} — balance on record: ${Number(f.gold_balance).toFixed(3)} g gold, Rs ${fmtRs(f.amount_balance)}, last movement ${fmtDate(f.last_movement)}.`,
                          confirmLabel: 'Send reminder',
                          busyLabel: 'Sending…',
                          run: () => void sendFollowup(f),
                        })}>
                          
                          {fuBusyId === f.id ? <><VaultWheel size="sm" /> Sending…</> : 'Send reminder'}
                        </ActionButton>
                      </div>
                      {fuSent[f.id] && <SentBox result={fuSent[f.id]} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* ---------- Occasions ---------- */}
      </>)}
      {sectionVisible(pages, 'crm_reminders.occasions') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Birthdays &amp; anniversaries</h3>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <div className="gv-field" style={{ marginBottom: 0, width: '12rem' }}>
            <label>Date</label>
            <input type="date" value={occDate} onChange={(e) => setOccDate(e.target.value)} />
          </div>
          <button className="gv-btn-secondary" onClick={() => { setOccasions(null); loadOccasions(occDate); }}>Show occasions</button>
        </div>
        <SummaryStrip items={occSummaryItems} loading={occasions === null} />
        {!occasions && <ListLoading />}
        {occasions && occasions.length === 0 && <ListEmpty>No birthdays or anniversaries on {fmtDate(occDate)}.</ListEmpty>}
        {occasions && occasions.length > 0 && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={occPager} noun="occasions" />
            </div>
          <ListExportButtons
            title="Birthdays & anniversaries"
            pageKey="crm_reminders.occasions"
            rows={occPager.filteredRows}
            criteria={[
              `Date: ${fmtDate(loadedOccDate)}`,
              occPager.query.trim() ? `Search: "${occPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ')}
            columns={[
              { header: 'Party', value: (o) => o.name, width: 30 },
              { header: 'Mobile', value: (o) => o.mobile, width: 18 },
              { header: 'Occasion', value: (o) => (o.occasion === 'birthday' ? 'Birthday' : 'Anniversary') },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Party</th><th>Occasion</th><th>Action</th></tr></thead>
            <tbody>
              {occPager.pageRows.map((o) => {
                const rowKey = `${o.id}-${o.occasion}-${occasions.indexOf(o)}`;
                return (
                  <tr key={rowKey}>
                    <td><strong>{o.name}</strong>{o.mobile ? <><br /><span className="gv-muted">{o.mobile}</span></> : null}</td>
                    <td><ToneBadge tone="ok">{o.occasion === 'birthday' ? 'Birthday' : 'Anniversary'}</ToneBadge></td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: 'min(12rem, 70vw)' }}>
                        <select style={selectStyle} value={occChannel[rowKey] ?? 'whatsapp'} aria-label="Channel"
                          onChange={(e) => setOccChannel((m) => ({ ...m, [rowKey]: e.target.value }))}>
                          {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                        </select>
                        <ActionButton action="sendMessage" disabled={occBusyId === rowKey}
                          onClick={() => setPendingConfirm({
                            title: 'Send this greeting?',
                            impact: `${o.occasion === 'birthday' ? 'Birthday' : 'Anniversary'} greeting to ${o.name}${o.mobile ? ` (${o.mobile})` : ''} by ${channelLabel(occChannel[rowKey] ?? 'whatsapp')}.`,
                            confirmLabel: 'Send greeting',
                            busyLabel: 'Sending…',
                            run: () => void sendOccasion(o, rowKey),
                          })}>
                          
                          {occBusyId === rowKey ? <><VaultWheel size="sm" /> Sending…</> : 'Send greeting'}
                        </ActionButton>
                      </div>
                      {occSent[rowKey] && <SentBox result={occSent[rowKey]} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          </>
        )}
      </div>

      {/* ---------- Ready notifications ---------- */}
      </>)}
      {sectionVisible(pages, 'crm_reminders.ready_for_collection') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Ready for collection — repairs</h3>
        <SummaryStrip items={rpSummaryItems} loading={repairs === null} />
        {!repairs && <ListLoading />}
        {repairs && repairs.length === 0 && <ListEmpty>No repair jobs are waiting at “ready” right now.</ListEmpty>}
        {repairs && repairs.length > 0 && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={rpPager} noun="repair jobs" />
            </div>
          <ListExportButtons
            title="Ready for collection — repairs"
            pageKey="crm_reminders.ready_for_collection"
            rows={rpPager.filteredRows}
            criteria={[
              rpFilter === 'today' ? 'Promised today' : rpFilter === 'overdue' ? 'Overdue' : '',
              rpPager.query.trim() ? `Search: "${rpPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Job', value: (r) => r.company_doc_no, width: 18 },
              { header: 'Customer', value: (r) => r.customer_name, width: 28 },
              { header: 'Item', value: (r) => r.item_description, width: 36 },
              { header: 'Status', value: () => 'Ready' },
              { header: 'Promised', value: (r) => r.promised_date, kind: 'date' },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Job</th><th>Status</th><th>Promised</th><th>Action</th></tr></thead>
            <tbody>
              {rpPager.pageRows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.company_doc_no ?? '—'}</strong>
                    <br />
                    <span className="gv-muted">{r.customer_name} · {r.item_description}</span>
                  </td>
                  <td><ToneBadge tone="ok">Ready</ToneBadge></td>
                  <td>{fmtDate(r.promised_date)}</td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: 'min(12rem, 70vw)' }}>
                      <select style={selectStyle} value={rpChannel[r.id] ?? 'whatsapp'} aria-label="Channel"
                        onChange={(e) => setRpChannel((m) => ({ ...m, [r.id]: e.target.value }))}>
                        {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                      </select>
                      <ActionButton action="sendMessage" disabled={rpBusyId === r.id} onClick={() => setPendingConfirm({
                        title: 'Send this “ready” message?',
                        impact: `Repair-ready message to ${r.customer_name} for job ${r.company_doc_no ?? '—'} (${r.item_description}) by ${channelLabel(rpChannel[r.id] ?? 'whatsapp')}.`,
                        confirmLabel: 'Send “ready” message',
                        busyLabel: 'Sending…',
                        run: () => void sendReady(r),
                      })}>
                        
                        {rpBusyId === r.id ? <><VaultWheel size="sm" /> Sending…</> : 'Send “ready” message'}
                      </ActionButton>
                    </div>
                    {rpSent[r.id] && <SentBox result={rpSent[r.id]} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          </>
        )}
      </div>

      {/* ---------- Owner daily summary ---------- */}
      </>)}
      {sectionVisible(pages, 'crm_reminders.owner_summary') && (<>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Owner daily summary</h3>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 14rem', maxWidth: '20rem' }}>
            <label>Branch</label>
            <SearchSelect
              ariaLabel="Branch"
              placeholder={branches.length === 0 ? 'No branches found' : 'Select a branch'}
              emptyText="No branch found"
              value={sumBranch}
              options={branches.map((b) => ({ id: b.id, label: `${b.code} - ${b.name}`, searchText: `${b.code} ${b.name}` }))}
              onChange={setSumBranch}
              onInvalidChange={setSumBranchInvalid}
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, width: '12rem' }}>
            <label>Date</label>
            <input type="date" value={sumDate} onChange={(e) => setSumDate(e.target.value)} />
          </div>
          <button className="gv-btn-secondary" disabled={sumBusy || sumBranchInvalid} onClick={loadSummary}>{sumBusy ? <><VaultWheel size="sm" /> Loading…</> : 'Show summary'}</button>
        </div>
        {summary && (
          <>
            <div className="gv-grid" style={{ marginBottom: '1rem' }}>
              {[
                ['Sales', `${summary.sales?.n ?? 0} bills · Rs ${fmtRs(summary.sales?.amount)}`],
                ['Old-gold purchases', `${summary.purchases?.n ?? 0} · Rs ${fmtRs(summary.purchases?.amount)}`],
                ['Receipts (gold/cash in)', `Rs ${fmtRs(summary.receipts?.amount_delta)}`],
                ['Payments (gold/cash out)', `Rs ${fmtRs(summary.payments?.amount_delta)}`],
                ['Cash in hand (open counters)', `Rs ${fmtRs(summary.cashInHand?.cash)}`],
                ['Gold in hand (open counters)', `${Number(summary.cashInHand?.gold ?? 0).toFixed(3)} g`],
              ].map(([label, value]) => (
                <div key={label} style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem' }}>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700 }}>{value}</div>
                  <div className="gv-muted" style={{ fontSize: '0.875rem' }}>{label}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap' }}>
              <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 14rem', maxWidth: '20rem' }}>
                <label>Send to (mobile / email)</label>
                <ContactInput kind="recipient" label="Send to" value={sumRecipient} onChange={(e) => setSumRecipient(e.target.value)} />
              </div>
              <div className="gv-field" style={{ marginBottom: 0, width: '10rem' }}>
                <label>Channel</label>
                <select style={selectStyle} value={sumChannel} onChange={(e) => setSumChannel(e.target.value)}>
                  {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
              <button className="gv-btn-secondary" disabled={sumBusy || !sumRecipient || sumBranchInvalid} onClick={() => setPendingConfirm({
                title: 'Queue this summary message?',
                impact: `Owner daily summary for ${branches.find((b) => b.id === sumBranch)?.name ?? 'the chosen branch'}, ${fmtDate(sumDate)}, to ${sumRecipient} by ${channelLabel(sumChannel)} — sales ${summary?.sales?.n ?? 0} bills · Rs ${fmtRs(summary?.sales?.amount)}, cash in hand Rs ${fmtRs(summary?.cashInHand?.cash)}, gold in hand ${Number(summary?.cashInHand?.gold ?? 0).toFixed(3)} g.`,
                confirmLabel: 'Queue summary message',
                busyLabel: 'Sending…',
                run: () => void sendSummary(),
              })}>
                {sumBusy ? <><VaultWheel size="sm" /> Sending…</> : 'Queue summary message'}
              </button>
            </div>
            {sumSent && <SentBox result={sumSent} />}
          </>
        )}
      </div>

      {/* ---------- Message log ---------- */}
      </>)}
      {sectionVisible(pages, 'crm_reminders.message_log') && (<>
      <div className="gv-card" style={{ padding: '1rem' }}>
        <h3 style={{ marginTop: 0 }}>Message log</h3>
        <SummaryStrip items={logSummaryItems} loading={log === null} />
        {!log && <ListLoading />}
        {log && log.length === 0 && <ListEmpty>No messages yet.</ListEmpty>}
        {log && log.length > 0 && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={logPager} noun="messages" />
            </div>
          <ListExportButtons
            title="Message log"
            pageKey="crm_reminders.message_log"
            rows={logPager.filteredRows}
            criteria={logPager.query.trim() ? `Search: "${logPager.query.trim()}"` : undefined}
            columns={[
              { header: 'Recipient', value: (m) => m.recipient, width: 26 },
              { header: 'When', value: (m) => m.created_at, kind: 'date' },
              { header: 'Status', value: (m) => (m.status === 'queued' ? 'Queued' : m.status) },
              { header: 'Channel', value: (m) => m.channel },
              { header: 'Type', value: (m) => kindLabel(m.template_kind), width: 30 },
              { header: 'Message', value: (m) => m.body, width: 70 },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Recipient</th><th>Status</th><th>Channel</th><th>Type</th><th>Message</th><th>Action</th></tr></thead>
              <tbody>
                {logPager.pageRows.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <strong>{m.recipient}</strong>
                        <br />
                        <span className="gv-muted">{new Date(m.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                      </td>
                      <td><ToneBadge tone={m.status === 'queued' ? 'muted' : m.status === 'failed' ? 'danger' : 'ok'}>{m.status === 'queued' ? 'Queued' : m.status}</ToneBadge></td>
                      <td>{m.channel}</td>
                      <td>{kindLabel(m.template_kind)}</td>
                      <td style={{ whiteSpace: 'pre-wrap', maxWidth: '26rem' }}>{m.body}</td>
                      <td>
                        <ActionStack>
                          <ActionButton action="details" onClick={() => setLogDetailsId(m.id)}>
                            Details
                          </ActionButton>
                        </ActionStack>
                      </td>
                    </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
      </>)}

      {detailsLog && (
        <DetailsDialog
          title={detailsLog.recipient}
          badge={<ToneBadge tone={detailsLog.status === 'queued' ? 'muted' : detailsLog.status === 'failed' ? 'danger' : 'ok'}>{detailsLog.status === 'queued' ? 'Queued' : detailsLog.status}</ToneBadge>}
          onClose={() => setLogDetailsId(null)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">To: </span>{detailsLog.recipient}</span>
            <span><span className="gv-muted">Channel: </span>{detailsLog.channel}</span>
            <span><span className="gv-muted">Type: </span>{kindLabel(detailsLog.template_kind)}</span>
            <span><span className="gv-muted">Status: </span>{detailsLog.status === 'queued' ? 'Queued' : detailsLog.status}</span>
            <span><span className="gv-muted">When: </span>{new Date(detailsLog.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '0.5rem 0 0' }}>{detailsLog.body}</p>
        </DetailsDialog>
      )}

      {pendingConfirm && (
        <ConfirmAction
          title={pendingConfirm.title}
          impact={pendingConfirm.impact}
          confirmLabel={pendingConfirm.confirmLabel}
          busyLabel={pendingConfirm.busyLabel}
          busy={tplBusy || fuBusyId !== null || occBusyId !== null || rpBusyId !== null || sumBusy}
          onConfirm={() => { const run = pendingConfirm.run; setPendingConfirm(null); run(); }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
