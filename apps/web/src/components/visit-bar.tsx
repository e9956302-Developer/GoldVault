'use client';

// Customer Visit bar (owner, 16 Dec 2026 — plan
// goldvault-customer-visit-session-plan.md): while a visit is open, a
// slim bar on transaction pages shows party, visit no., entries count
// and running net gold/cash, with Close Visit. The active visit is
// kept in localStorage so it survives moving between transaction
// pages in the same sitting. Document saves carry NO visitId: the
// API auto-links each posted document to the party's open visit. A
// document saved with no active visit is grouped
// by the API's silent auto-visit — the bar then adopts that visit on
// the next page load via GET /visits/open.
//
// API CONTRACT (exact, reconciled 16 Dec 2026):
//   GET  /visits?date=&from=&to=&partyId=&branchId=&status=&search=&deleted=1
//        -> { visits: Visit[], summary: { visits_today, open, closed,
//             parties_today, gold_net_today, cash_net_today } }
//   GET  /visits/:id -> Visit & { entries: VisitEntry[] }
//   GET  /visits/open?partyId= -> Visit | null
//   POST /visits { partyId, branchId?, counterId?, note?, shiftLabel? }
//        -> Visit (+ warning when already open)
//   PATCH /visits/:id { note?, shiftLabel? } -> Visit
//   POST /visits/:id/close {} -> Visit & { entries }
//   POST /visits/:id/reopen { reason } -> Visit
//   DELETE /visits/:id { reason } ; POST /visits/:id/restore {}
//   Document saves need NO visitId (posting auto-links).
//   Ledger lines carry visit_id/visit_no.
//   Print summary: /print/visit_summary/:id (print API docType).
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ActionButton, ConfirmAction } from './record-actions';

export interface Visit {
  id: string;
  visit_no: string;
  branch_serial_no?: string | null;
  party_id: string;
  party_name: string;
  branch_id?: string | null;
  branch_name?: string | null;
  counter_name?: string | null;
  shift_label?: string | null;
  status: 'open' | 'closed' | string;
  opened_at: string;
  closed_at?: string | null;
  opened_by_name?: string | null;
  closed_by_name?: string | null;
  auto_closed?: boolean;
  note?: string | null;
  entry_count: number;
  gold_in?: string | number; gold_out?: string | number; gold_net?: string | number;
  cash_in?: string | number; cash_out?: string | number; cash_net?: string | number;
  opening_gold?: string | number; opening_cash?: string | number;
  closing_gold?: string | number; closing_cash?: string | number;
  deleted_at?: string | null;
}

export interface VisitEntry {
  id: string;
  document_id: string;
  entity_table?: string;
  doc_type: string;
  type_label?: string | null;
  document_no: string | null;
  branch_serial_no?: string | null;
  doc_date: string;
  created_at?: string | null;
  gold_delta: string | number;
  cash_delta: string | number;
  running_gold: string | number;
  running_cash: string | number;
  status?: string | null;
  original_document_no?: string | null;
  original_visit_no?: string | null;
}

export interface ActiveVisit {
  id: string;
  visit_no: string;
  party_id: string;
  party_name: string;
}

const KEY = 'gv-active-visit';
const EVENT = 'gv-active-visit-change';

export function getActiveVisit(): ActiveVisit | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as ActiveVisit) : null;
  } catch { return null; }
}

export function setActiveVisit(v: ActiveVisit | null) {
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
  } catch { /* private mode */ }
  window.dispatchEvent(new Event(EVENT));
}

/** Read ?party=&visit=&visitNo=&partyName= deep-link params (Add Entry
 *  shortcuts from the Visits page): returns the party to prefill and
 *  adopts the visit as active. Call once on mount. */
export function adoptVisitFromQuery(): string | null {
  try {
    const q = new URLSearchParams(window.location.search);
    const party = q.get('party');
    const visit = q.get('visit');
    if (party && visit) {
      setActiveVisit({
        id: visit,
        visit_no: q.get('visitNo') ?? '',
        party_id: party,
        party_name: q.get('partyName') ?? '',
      });
    }
    return party;
  } catch { return null; }
}

export const fmtGold = (v: string | number | null | undefined) =>
  Number(v ?? 0).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
export const fmtRs = (v: string | number | null | undefined) =>
  Number(v ?? 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function VisitBar() {
  const [active, setActive] = useState<ActiveVisit | null>(null);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async (a: ActiveVisit | null) => {
    if (!a) { setVisit(null); return; }
    try {
      const v = await api<Visit>(`/visits/${a.id}`);
      if (v.status !== 'open') { setActiveVisit(null); setVisit(null); return; }
      setVisit(v);
      if (v.visit_no && v.visit_no !== a.visit_no) {
        setActiveVisit({ ...a, visit_no: v.visit_no, party_name: v.party_name });
      }
    } catch { /* bar is an enhancement; page works without it */ }
  }, []);

  useEffect(() => {
    const sync = () => {
      const a = getActiveVisit();
      setActive(a);
      void refresh(a);
    };
    sync();
    // Adopt a silent auto-visit the API opened for this counter, so
    // the second entry of a sitting shows the combined bar.
    if (!getActiveVisit()) {
      api<Visit | null>('/visits/open')
        .then((v) => {
          if (v && v.status === 'open') {
            setActiveVisit({ id: v.id, visit_no: v.visit_no, party_id: v.party_id, party_name: v.party_name });
          }
        })
        .catch(() => { /* no open visit / endpoint pending */ });
    }
    window.addEventListener(EVENT, sync);
    window.addEventListener('focus', sync);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('focus', sync); };
  }, [refresh]);

  if (!active) return null;
  const netGold = visit?.gold_net ?? 0;
  const netCash = visit?.cash_net ?? 0;
  return (
    <div className="gv-visit-bar" role="region" aria-label="Active customer visit">
      <span className="gv-visit-bar-label">Visit</span>
      <strong>{active.visit_no || visit?.visit_no || '…'}</strong>
      <span className="gv-visit-bar-party">{active.party_name || visit?.party_name}</span>
      <span className="gv-muted">
        {visit ? `${visit.entry_count} ${visit.entry_count === 1 ? 'entry' : 'entries'}` : '…'}
        {' · Net gold '}{fmtGold(netGold)} g{' · Net cash Rs '}{fmtRs(netCash)}
      </span>
      <span className="gv-visit-bar-spacer" />
      {error && <span className="gv-error" role="alert">{error}</span>}
      <a className="gv-visit-bar-link" href={`/visits?visit=${active.id}`}>Open visit</a>
      <ActionButton action="closeVisit" disabled={busy} onClick={() => setClosing(true)}>Close Visit</ActionButton>
      {closing && (
        <ConfirmAction
          title="Close visit"
          impact={`Close visit ${active.visit_no} for ${active.party_name}? Entries already saved stay separate documents; new entries will start a new visit.`}
          confirmLabel="Close visit"
          busyLabel="Closing…"
          confirmAction="closeVisit"
          busy={busy}
          onCancel={() => setClosing(false)}
          onConfirm={async () => {
            setBusy(true); setError('');
            try {
              await api(`/visits/${active.id}/close`, { method: 'POST', body: '{}' });
              setActiveVisit(null);
              setClosing(false);
            } catch (err: any) { setError(err.message); setClosing(false); }
            finally { setBusy(false); }
          }}
        />
      )}
    </div>
  );
}
