import { dAdd, dIsNegative, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';

/**
 * Customer Visit / Session grouping (owner, 16 Dec 2026 — plan
 * goldvault-customer-visit-session-plan.md). A visit groups the
 * separate documents one party does in one sitting/shift; it never
 * merges postings or balances. This module is the ONE registry of
 * party transaction families that can sit in a visit — the posting
 * hook, the link endpoint and the visit entry loader all derive from
 * it. Expenses (no party), openings (migration), workshop karigar
 * work and transfers are deliberately excluded.
 */
export interface VisitFamily {
  /** Print docType for the per-entry voucher. */
  docType: string;
  label: string;
  /** Head table carries counter_session_id. */
  counterSession: boolean;
}

export const VISIT_FAMILIES: Record<string, VisitFamily> = {
  gold_cast_documents: { docType: 'gold_cast', label: 'Gold Cast', counterSession: true },
  gold_cast_jewellery_documents: { docType: 'gold_cast_jewellery', label: 'Gold Cast Jewellery', counterSession: true },
  jewellery_order_documents: { docType: 'jewellery_order', label: 'Jewellery Order', counterSession: true },
  jewellery_receive_documents: { docType: 'jewellery_receive', label: 'Jewellery Receive', counterSession: true },
  gold_cash_documents: { docType: 'gold_cash', label: 'Gold/Cash', counterSession: true },
  old_gold_purchase_documents: { docType: 'old_gold_purchase', label: 'Old Gold Purchase', counterSession: true },
  sales_documents: { docType: 'ready_made_sale', label: 'Sale', counterSession: true },
  melting_documents: { docType: 'melting', label: 'Melting & Refining', counterSession: false },
  repair_documents: { docType: 'repair_job', label: 'Repair Job', counterSession: true },
  conversion_documents: { docType: 'gold_conversion', label: 'Gold Conversion', counterSession: false },
};

export function isVisitFamily(entityTable: string): boolean {
  return Object.prototype.hasOwnProperty.call(VISIT_FAMILIES, entityTable);
}

/** Display label for one entry: family label, Gold/Cash split by kind,
 *  returns marked — e.g. "Gold Cast Return", "Gold/Cash Payment". */
export function visitEntryLabel(entityTable: string, doc: { kind?: string | null; is_return?: boolean | null }): string {
  const fam = VISIT_FAMILIES[entityTable];
  let label = fam ? fam.label : entityTable;
  if (entityTable === 'gold_cash_documents') {
    label = doc.kind === 'payment' ? 'Gold/Cash Payment' : 'Gold/Cash Receive';
  }
  if (doc.is_return) label = `${label} Return`;
  return label;
}

export interface VisitTotals {
  entry_count: number;
  gold_in: string; gold_out: string; gold_net: string;
  cash_in: string; cash_out: string; cash_net: string;
  opening_gold: string; opening_cash: string;
  closing_gold: string; closing_cash: string;
}

/**
 * Visit totals + running balances from the opening snapshot and each
 * entry's ledger effect (party-ledger deltas: positive = party owes
 * the shop more). Gold in/out split by sign of the party-balance
 * effect. Exact decimal strings throughout — never floats.
 */
export function computeVisitTotals(
  openingGold: string,
  openingCash: string,
  deltas: { gold_delta: string; cash_delta: string }[],
): { totals: VisitTotals; running: { running_gold: string; running_cash: string }[] } {
  let goldIn = '0', goldOut = '0', cashIn = '0', cashOut = '0';
  let runGold = dAdd(openingGold || '0', '0', GOLD_SCALE);
  let runCash = dAdd(openingCash || '0', '0', MONEY_SCALE);
  const running = deltas.map((d) => {
    const g = dAdd(String(d.gold_delta ?? '0'), '0', GOLD_SCALE);
    const c = dAdd(String(d.cash_delta ?? '0'), '0', MONEY_SCALE);
    if (dIsNegative(g, GOLD_SCALE)) goldOut = dAdd(goldOut, g.slice(1), GOLD_SCALE);
    else goldIn = dAdd(goldIn, g, GOLD_SCALE);
    if (dIsNegative(c, MONEY_SCALE)) cashOut = dAdd(cashOut, c.slice(1), MONEY_SCALE);
    else cashIn = dAdd(cashIn, c, MONEY_SCALE);
    runGold = dAdd(runGold, g, GOLD_SCALE);
    runCash = dAdd(runCash, c, MONEY_SCALE);
    return { running_gold: runGold, running_cash: runCash };
  });
  return {
    totals: {
      entry_count: deltas.length,
      gold_in: goldIn, gold_out: goldOut,
      gold_net: dAdd(goldIn, `-${goldOut}`, GOLD_SCALE),
      cash_in: cashIn, cash_out: cashOut,
      cash_net: dAdd(cashIn, `-${cashOut}`, MONEY_SCALE),
      opening_gold: dAdd(openingGold || '0', '0', GOLD_SCALE),
      opening_cash: dAdd(openingCash || '0', '0', MONEY_SCALE),
      closing_gold: runGold, closing_cash: runCash,
    },
    running,
  };
}
