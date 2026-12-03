'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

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
  return Number(v ?? 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
      <p style={{ margin: '0 0 0.35rem' }}><strong>Queued.</strong> <span className="gv-muted">No WhatsApp/SMS provider is connected yet, so this message is saved on the customer&apos;s record as “queued” — it will go out once a provider is connected, and nothing is lost.</span></p>
      <p style={{ margin: '0 0 0.35rem', whiteSpace: 'pre-wrap' }}>{result.body}</p>
      {result.waLink && (
        <p style={{ margin: 0 }}><a href={result.waLink} target="_blank" rel="noreferrer">Open in WhatsApp to send it yourself now →</a></p>
      )}
    </div>
  );
}

export default function CrmPage() {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Templates
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [tplKind, setTplKind] = useState('balance_followup');
  const [tplBody, setTplBody] = useState('');
  const [tplBusy, setTplBusy] = useState(false);

  // Follow-ups
  const [days, setDays] = useState('30');
  const [followups, setFollowups] = useState<Followup[] | null>(null);
  const [fuChannel, setFuChannel] = useState<Record<string, string>>({});
  const [fuBusyId, setFuBusyId] = useState<string | null>(null);
  const [fuSent, setFuSent] = useState<Record<string, SentResult>>({});

  // Occasions
  const [occDate, setOccDate] = useState(today());
  const [occasions, setOccasions] = useState<Occasion[] | null>(null);
  const [occChannel, setOccChannel] = useState<Record<string, string>>({});
  const [occBusyId, setOccBusyId] = useState<string | null>(null);
  const [occSent, setOccSent] = useState<Record<string, SentResult>>({});

  // Ready repairs
  const [repairs, setRepairs] = useState<Repair[] | null>(null);
  const [rpChannel, setRpChannel] = useState<Record<string, string>>({});
  const [rpBusyId, setRpBusyId] = useState<string | null>(null);
  const [rpSent, setRpSent] = useState<Record<string, SentResult>>({});

  // Owner summary
  const [branches, setBranches] = useState<Branch[]>([]);
  const [sumBranch, setSumBranch] = useState('');
  const [sumDate, setSumDate] = useState(today());
  const [summary, setSummary] = useState<any | null>(null);
  const [sumBusy, setSumBusy] = useState(false);
  const [sumRecipient, setSumRecipient] = useState('');
  const [sumChannel, setSumChannel] = useState('whatsapp');
  const [sumSent, setSumSent] = useState<SentResult | null>(null);

  // Message log
  const [log, setLog] = useState<LogRow[] | null>(null);

  const toggleTemplate = async (t: Template) => {
    setTplBusy(true);
    try {
      await api(`/crm/templates/${t.id}/active`, { method: 'POST', body: JSON.stringify({ isActive: !t.is_active }) });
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
    try { setFollowups(await api<Followup[]>(`/crm/followups?days=${encodeURIComponent(d || '30')}`)); }
    catch (err: any) { setError(err.message); }
  }, []);
  const loadOccasions = useCallback(async (date: string) => {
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

  async function saveTemplate(e: React.FormEvent) {
    e.preventDefault();
    setTplBusy(true); setError(''); setNotice('');
    try {
      await api('/crm/templates', { method: 'POST', body: JSON.stringify({ kind: tplKind, body: tplBody }) });
      setNotice('Template saved — this version is now the one in use for that message type.');
      setTplBody('');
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
    if (!sumBranch) { setError('Choose a branch first.'); return; }
    setSumBusy(true); setError(''); setSumSent(null);
    try {
      setSummary(await api<any>(`/crm/owner-summary?branchId=${encodeURIComponent(sumBranch)}&date=${encodeURIComponent(sumDate)}`));
    } catch (err: any) { setError(err.message); } finally { setSumBusy(false); }
  }

  async function sendSummary() {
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
  // is kind, then newest first, so the first row per kind is the one in use.
  const seenKinds = new Set<string>();

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>CRM — reminders &amp; messages</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Customer reminders, greetings and the owner&apos;s daily summary, all written from your own templates.
        Until a WhatsApp/SMS provider is connected, every message is rendered, saved on the customer&apos;s record
        and marked <strong>queued</strong> — and WhatsApp messages get a click-to-send link so staff can send them right away.
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- Templates ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Message templates</h3>
        <form onSubmit={saveTemplate}>
          <div style={gridStyle}>
            <div className="gv-field">
              <label>Message type</label>
              <select style={selectStyle} value={tplKind} onChange={(e) => setTplKind(e.target.value)}>
                {TEMPLATE_KINDS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
          </div>
          <p className="gv-muted" style={{ marginTop: 0 }}>{TEMPLATE_KINDS.find((t) => t.key === tplKind)?.help}</p>
          <div className="gv-field">
            <label>Message text</label>
            <textarea required rows={4} value={tplBody} onChange={(e) => setTplBody(e.target.value)}
              style={{ padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', fontSize: '1rem', width: '100%', fontFamily: 'inherit' }}
              placeholder="Assalam-o-Alaikum {{name}}, your balance with {{company_name}} is Rs {{amount_balance}} and {{gold_balance}} g gold. Please visit or call us. Thank you." />
          </div>
          <p className="gv-muted" style={{ marginTop: 0 }}>
            Placeholders you can use: <code>{'{{company_name}}'}</code> your shop name · <code>{'{{name}}'}</code> customer name ·{' '}
            <code>{'{{gold_balance}}'}</code> gold owed (g) · <code>{'{{amount_balance}}'}</code> cash owed (Rs) ·{' '}
            <code>{'{{doc_no}}'}</code> job/order number (ready messages) · <code>{'{{occasion}}'}</code> (greetings) ·{' '}
            for the owner summary: <code>{'{{date}}'}</code>, <code>{'{{sales_count}}'}</code>, <code>{'{{sales_amount}}'}</code>,{' '}
            <code>{'{{purchases_count}}'}</code>, <code>{'{{purchases_amount}}'}</code>, <code>{'{{receipts_amount}}'}</code>,{' '}
            <code>{'{{payments_amount}}'}</code>, <code>{'{{cash_in_hand}}'}</code>, <code>{'{{gold_in_hand}}'}</code>.
            Optional parts: <code>{'{{#if amount_balance}} … {{/if}}'}</code> prints only when the value is non-zero.
            Saving creates a new version — the newest ACTIVE version of each type is the one used.
            Switch a version off to fall back to the previous active one, or to stop that message type.
          </p>
          <button className="gv-btn" type="submit" disabled={tplBusy} style={{ width: 'auto' }}>
            {tplBusy ? 'Saving…' : 'Save template'}
          </button>
        </form>

        {!templates && <p className="gv-muted">Loading templates…</p>}
        {templates && templates.length === 0 && <p className="gv-muted">No templates yet — write the first one above. A message type cannot be sent until it has a template.</p>}
        {templates && templates.length > 0 && (
          <table className="gv-table" style={{ marginTop: '1rem' }}>
            <thead><tr><th>Type</th><th>Text</th><th>Saved</th><th></th></tr></thead>
            <tbody>
              {templates.map((t) => {
                const inUse = t.is_active && !seenKinds.has(t.kind);
                if (t.is_active) seenKinds.add(t.kind);
                return (
                  <tr key={t.id}>
                    <td>{kindLabel(t.kind)}{inUse && <> <span style={{ border: '1px solid var(--gv-accent)', color: 'var(--gv-accent)', borderRadius: '999px', padding: '0.05rem 0.5rem', fontSize: '0.8rem' }}>In use</span></>}{!t.is_active && <> <span className="gv-muted" style={{ border: '1px solid var(--gv-border)', borderRadius: '999px', padding: '0.05rem 0.5rem', fontSize: '0.8rem' }}>Off</span></>}</td>
                    <td style={{ whiteSpace: 'pre-wrap', maxWidth: '30rem' }}>{t.body}</td>
                    <td className="gv-muted">{new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="gv-btn-secondary" type="button" onClick={() => { setTplKind(t.kind); setTplBody(t.body); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit as new version</button>{' '}
                      <button className="gv-btn-secondary" type="button" disabled={tplBusy} onClick={() => toggleTemplate(t)}>{t.is_active ? 'Switch off' : 'Switch on'}</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ---------- Balance follow-ups ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Balance follow-ups</h3>
        <p className="gv-muted" style={{ marginTop: 0 }}>
          Parties whose balance has not moved for a while — the ones worth a polite reminder.
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <div className="gv-field" style={{ marginBottom: 0, width: '10rem' }}>
            <label>No movement for (days)</label>
            <input type="number" min="1" value={days} onChange={(e) => setDays(e.target.value)} />
          </div>
          <button className="gv-btn-secondary" onClick={() => { setFollowups(null); loadFollowups(days); }}>Refresh list</button>
        </div>
        {!followups && <p className="gv-muted">Loading…</p>}
        {followups && followups.length === 0 && <p className="gv-muted">Nobody to follow up — every balance has moved within {days || 30} days.</p>}
        {followups && followups.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="gv-table">
              <thead><tr><th>Party</th><th>Mobile</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th><th>Last movement</th><th>Send reminder</th></tr></thead>
              <tbody>
                {followups.map((f) => (
                  <tr key={f.id}>
                    <td>{f.name}</td>
                    <td>{f.mobile ?? '—'}</td>
                    <td className="gv-num">{Number(f.gold_balance).toFixed(3)}</td>
                    <td className="gv-num">{fmtRs(f.amount_balance)}</td>
                    <td>{fmtDate(f.last_movement)}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <select style={{ ...selectStyle, width: 'auto' }} value={fuChannel[f.id] ?? 'whatsapp'}
                          onChange={(e) => setFuChannel((m) => ({ ...m, [f.id]: e.target.value }))}>
                          {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                        </select>
                        <button className="gv-btn-secondary" disabled={fuBusyId === f.id} onClick={() => sendFollowup(f)}>
                          {fuBusyId === f.id ? 'Sending…' : 'Send reminder'}
                        </button>
                      </div>
                      {fuSent[f.id] && <SentBox result={fuSent[f.id]} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ---------- Occasions ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Birthdays &amp; anniversaries</h3>
        <p className="gv-muted" style={{ marginTop: 0 }}>
          Taken from the birthday and anniversary dates on each party&apos;s record — to add or change one,
          edit the party in <a href="/parties">Parties</a>.
        </p>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <div className="gv-field" style={{ marginBottom: 0, width: '12rem' }}>
            <label>Date</label>
            <input type="date" value={occDate} onChange={(e) => setOccDate(e.target.value)} />
          </div>
          <button className="gv-btn-secondary" onClick={() => { setOccasions(null); loadOccasions(occDate); }}>Show occasions</button>
        </div>
        {!occasions && <p className="gv-muted">Loading…</p>}
        {occasions && occasions.length === 0 && <p className="gv-muted">No birthdays or anniversaries on {fmtDate(occDate)}.</p>}
        {occasions && occasions.length > 0 && (
          <table className="gv-table">
            <thead><tr><th>Party</th><th>Occasion</th><th>Mobile</th><th>Send greeting</th></tr></thead>
            <tbody>
              {occasions.map((o, i) => {
                const rowKey = `${o.id}-${o.occasion}-${i}`;
                return (
                  <tr key={rowKey}>
                    <td>{o.name}</td>
                    <td>{o.occasion === 'birthday' ? 'Birthday' : 'Anniversary'}</td>
                    <td>{o.mobile ?? '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <select style={{ ...selectStyle, width: 'auto' }} value={occChannel[rowKey] ?? 'whatsapp'}
                          onChange={(e) => setOccChannel((m) => ({ ...m, [rowKey]: e.target.value }))}>
                          {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                        </select>
                        <button className="gv-btn-secondary" disabled={occBusyId === rowKey}
                          onClick={() => sendOccasion(o, rowKey)}>
                          {occBusyId === rowKey ? 'Sending…' : 'Send greeting'}
                        </button>
                      </div>
                      {occSent[rowKey] && <SentBox result={occSent[rowKey]} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ---------- Ready notifications ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Ready for collection — repairs</h3>
        {!repairs && <p className="gv-muted">Loading…</p>}
        {repairs && repairs.length === 0 && <p className="gv-muted">No repair jobs are waiting at “ready” right now.</p>}
        {repairs && repairs.length > 0 && (
          <table className="gv-table">
            <thead><tr><th>Job no.</th><th>Customer</th><th>Item</th><th>Promised</th><th>Tell the customer</th></tr></thead>
            <tbody>
              {repairs.map((r) => (
                <tr key={r.id}>
                  <td>{r.company_doc_no ?? '—'}</td>
                  <td>{r.customer_name}</td>
                  <td>{r.item_description}</td>
                  <td>{fmtDate(r.promised_date)}</td>
                  <td>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <select style={{ ...selectStyle, width: 'auto' }} value={rpChannel[r.id] ?? 'whatsapp'}
                        onChange={(e) => setRpChannel((m) => ({ ...m, [r.id]: e.target.value }))}>
                        {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                      </select>
                      <button className="gv-btn-secondary" disabled={rpBusyId === r.id} onClick={() => sendReady(r)}>
                        {rpBusyId === r.id ? 'Sending…' : 'Send “ready” message'}
                      </button>
                    </div>
                    {rpSent[r.id] && <SentBox result={rpSent[r.id]} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="gv-muted" style={{ marginBottom: 0 }}>
          Order-ready messages are sent from the order&apos;s own screen. Workshop and melting/refining jobs do not
          have a ready-message in the system yet — only repairs and orders do.
        </p>
      </div>

      {/* ---------- Owner daily summary ---------- */}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Owner daily summary</h3>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 14rem', maxWidth: '20rem' }}>
            <label>Branch</label>
            <select style={selectStyle} value={sumBranch} onChange={(e) => setSumBranch(e.target.value)}>
              {branches.length === 0 && <option value="">No branches found</option>}
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
            </select>
          </div>
          <div className="gv-field" style={{ marginBottom: 0, width: '12rem' }}>
            <label>Date</label>
            <input type="date" value={sumDate} onChange={(e) => setSumDate(e.target.value)} />
          </div>
          <button className="gv-btn-secondary" disabled={sumBusy} onClick={loadSummary}>{sumBusy ? 'Loading…' : 'Show summary'}</button>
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
                <input value={sumRecipient} onChange={(e) => setSumRecipient(e.target.value)} placeholder="e.g. 0300 1234567" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0, width: '10rem' }}>
                <label>Channel</label>
                <select style={selectStyle} value={sumChannel} onChange={(e) => setSumChannel(e.target.value)}>
                  {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </div>
              <button className="gv-btn-secondary" disabled={sumBusy || !sumRecipient} onClick={sendSummary}>
                {sumBusy ? 'Sending…' : 'Queue summary message'}
              </button>
            </div>
            <p className="gv-muted">Uses your “Owner daily summary” template with the figures above filled in.</p>
            {sumSent && <SentBox result={sumSent} />}
          </>
        )}
      </div>

      {/* ---------- Message log ---------- */}
      <div className="gv-card" style={{ padding: '1rem' }}>
        <h3 style={{ marginTop: 0 }}>Message log</h3>
        {!log && <p className="gv-muted">Loading…</p>}
        {log && log.length === 0 && <p className="gv-muted">No messages yet. Everything sent from this page will be recorded here.</p>}
        {log && log.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="gv-table">
              <thead><tr><th>When</th><th>To</th><th>Channel</th><th>Type</th><th>Status</th><th>Message</th></tr></thead>
              <tbody>
                {log.map((m) => (
                  <tr key={m.id}>
                    <td className="gv-muted">{new Date(m.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td>{m.recipient}</td>
                    <td>{m.channel}</td>
                    <td>{kindLabel(m.template_kind)}</td>
                    <td>{m.status === 'queued' ? 'Queued (no provider connected)' : m.status}</td>
                    <td style={{ whiteSpace: 'pre-wrap', maxWidth: '26rem' }}>{m.body}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
