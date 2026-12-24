'use client';
import { partyOption } from '@/lib/party-option';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type PartyOpt, type LedgerResult, filterGrid,
  fmtDate, fmtGold, fmtRs, fmtPair, today, monthStart,
  useBranches, useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { VaultWheel } from '@/components/vault-wheel';

// Party Ledger report page (split from /reports, 15 Dec 2026).
// Deep link from the Parties page: /reports/party-ledger?party=<id>
// (the old /reports?party=<id> link is forwarded by the overview).
// Debit = movements increasing what the party owes the shop,
// credit = movements reducing it; both derived from entry deltas.

export default function PartyLedgerPage() {
  const { ready, granted } = useReportGrant('reports.party_ledger');
  const { error, notice, fail, note } = useReportMessages();
  const { branches, isManagement, fixedBranchId } = useBranches(fail);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [partyId, setPartyId] = useState('');
  const [partyInvalid, setPartyInvalid] = useState(false);
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [ledger, setLedger] = useState<LedgerResult | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (id: string, f: string, t: string) => {
    if (!id) { fail(new Error('Choose a party first.')); return; }
    setBusy(true);
    try { setLedger(await api<LedgerResult>(`/reports/party-ledger/${id}?from=${f}&to=${t}`)); note(''); }
    catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail, note]);

  useEffect(() => {
    if (!granted) return;
    api<PartyOpt[]>('/parties?picker=1&limit=200').then(setParties).catch((err: any) => { if (!/Missing right/.test(err.message ?? '')) fail(err.message); });
    const deepParty = new URLSearchParams(window.location.search).get('party');
    if (deepParty) {
      setPartyId(deepParty);
      void load(deepParty, monthStart(), today());
    }
  }, [granted, fail, load]);

  const entries = ledger?.entries ?? [];
  const pager = useRecordPager(entries, (e) => [
    e.document_no ?? '', e.visit_no ?? '', e.entity_table, fmtDate(e.doc_date), e.d_gold, e.d_amount,
  ].join(' '));
  // Filtered totals (owner, 24 Dec 2026): debit/credit sum only the
  // entries matching the search; opening/closing stay the ledger's.
  const debit = pager.filteredRows.reduce(
    (a, e) => ({ gold: a.gold + Math.max(0, Number(e.d_gold)), cash: a.cash + Math.max(0, Number(e.d_amount)) }),
    { gold: 0, cash: 0 },
  );
  const credit = pager.filteredRows.reduce(
    (a, e) => ({ gold: a.gold + Math.min(0, Number(e.d_gold)), cash: a.cash + Math.min(0, Number(e.d_amount)) }),
    { gold: 0, cash: 0 },
  );

  const criteria = [
    isManagement === false && fixedBranchId ? `Branch: ${branches.find((b) => b.id === fixedBranchId)?.name ?? ''}` : 'All branches',
    ledger ? `Party: ${ledger.party.party_code ? `${ledger.party.party_code} - ` : ''}${ledger.party.name}` : '',
    ledger ? `From: ${fmtDate(ledger.from)}` : '',
    ledger ? `To: ${fmtDate(ledger.to)}` : '',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  useReportShortcuts({ hasSearch: entries.length > 0 });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      <SummaryStrip
        loading={busy}
        items={[
          { label: 'Opening balance', value: ledger ? fmtPair(Number(ledger.opening.gold), Number(ledger.opening.amount)) : '—' },
          { label: 'Closing balance', value: ledger ? fmtPair(Number(ledger.closing.gold), Number(ledger.closing.amount)) : '—', tone: 'ledger' },
          { label: 'Entries in period', value: ledger ? pager.filteredRows.length : '—' },
          { label: 'Total debit', value: ledger ? fmtPair(debit.gold, debit.cash) : '—', tone: 'receive' },
          { label: 'Total credit', value: ledger ? fmtPair(Math.abs(credit.gold), Math.abs(credit.cash)) : '—', tone: 'pay' },
        ]}
      />
      <div className="gv-card" style={{ padding: '0.75rem 1rem' }}>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.5rem' }}>
          <div className="gv-field">
            <label>Party</label>
            <SearchSelect
              ariaLabel="Party"
              placeholder="Choose a party…"
              emptyText="No party found"
              value={partyId}
              options={parties.map(partyOption)}
              onChange={setPartyId}
              onInvalidChange={setPartyInvalid}
            />
          </div>
          <div className="gv-field">
            <label>From</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="gv-field">
            <label>To</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (partyInvalid) { fail(new Error('Select a party from the list.')); return; } void load(partyId, from, to); }}>
              {busy ? <><VaultWheel size="sm" /> Loading…</> : 'Show ledger'}
            </button>
          </div>
        </div>
        {ledger && (
          <>
            <p style={{ margin: '0 0 0.5rem' }}>
              <strong>{ledger.party.name}</strong>
              <span className="gv-muted"> — opening balance: </span>{fmtGold(ledger.opening.gold)} g · Rs {fmtRs(ledger.opening.amount)}
              <span className="gv-muted"> — closing balance: </span>{fmtGold(ledger.closing.gold)} g · Rs {fmtRs(ledger.closing.amount)}
            </p>
            {entries.length === 0 && <p className="gv-muted">No movements in this period.</p>}
            {entries.length > 0 && (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                    <RecordPagerBar pager={pager} noun="entries" />
                  </div>
                  <ListExportButtons
                    title="Party Ledger"
                    pageKey="reports.party_ledger"
                    rows={pager.filteredRows}
                    criteria={criteria}
                    columns={[
                      { header: 'Date', value: (e) => e.doc_date, kind: 'date' },
                      { header: 'Document', value: (e) => `${e.document_no ?? '\u2014'} (${e.entity_table.replace(/_documents$/, '').replace(/_/g, ' ')})` },
                      { header: 'Visit', value: (e) => e.visit_no ?? null },
                      { header: 'Gold \u0394 (g)', value: (e) => e.d_gold, kind: 'gold', total: true },
                      { header: 'Amount \u0394 (Rs)', value: (e) => e.d_amount, kind: 'money', total: true },
                      { header: 'Balance gold (g)', value: (e) => e.running_gold, kind: 'gold' },
                      { header: 'Balance cash (Rs)', value: (e) => e.running_amount, kind: 'money' },
                    ]}
                  />
                </div>
                <div className="gv-table-wrap">
                  <table className="gv-table" style={{ width: '100%' }}>
                    <thead><tr><th>Date</th><th>Document</th><th>Visit</th><th className="gv-num">Gold Δ (g)</th><th className="gv-num">Amount Δ (Rs)</th><th className="gv-num">Balance gold (g)</th><th className="gv-num">Balance cash (Rs)</th></tr></thead>
                    <tbody>
                      {pager.pageRows.map((e) => (
                        <tr key={e.id}>
                          <td>{fmtDate(e.doc_date)}</td>
                          <td>{e.document_no ?? '—'} <span className="gv-muted">({e.entity_table.replace(/_documents$/, '').replace(/_/g, ' ')})</span></td>
                          <td>{e.visit_no
                            ? <a href={`/visits?visit=${e.visit_id ?? ''}`}>{e.visit_no}</a>
                            : '—'}</td>
                          <td className="gv-num">{fmtGold(e.d_gold)}</td>
                          <td className="gv-num">{fmtRs(e.d_amount)}</td>
                          <td className="gv-num">{fmtGold(e.running_gold)}</td>
                          <td className="gv-num">{fmtRs(e.running_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </ReportGate>
  );
}
