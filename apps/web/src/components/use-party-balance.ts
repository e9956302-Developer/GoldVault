'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export interface PartyCounterBalance {
  counter_id: string | null;
  counter_name: string | null;
  branch_id: string | null;
  branch_name: string | null;
  gold_balance: string;
  amount_balance: string;
  is_my_counter?: boolean;
}

export interface PartyBalance {
  /** Counter balance — the settlement/Expected basis (Lane D). */
  gold_balance: string;
  amount_balance: string;
  /** Overall party balance across every counter, shown separately. */
  overall_gold_balance: string;
  overall_amount_balance: string;
  counter_id: string | null;
  counter_name: string | null;
  counters: PartyCounterBalance[];
}

/**
 * Selected party's balance preview, counter-wise (Lane D, 24 Dec
 * 2026). The party master is shared; the balance is per counter.
 * Pass the form's counterSessionId so Balance/Expected use THAT
 * counter's balance; with no session the API defaults to the
 * employee's assigned counter (a Manager with no session selected
 * yet gets counter_* null and the overall figures stand in until a
 * session is picked — counter_name stays null so the panel labels
 * them Overall, never as a counter balance).
 *   GET /parties/:id/balance?counterSessionId= ->
 *   { gold_balance/amount_balance (overall), counter_*,
 *     overall_*, counter_id, counter_name, counters[] }
 */
export function usePartyBalance(partyId: string, counterSessionId?: string): PartyBalance | null {
  const [balance, setBalance] = useState<PartyBalance | null>(null);
  useEffect(() => {
    if (!partyId) { setBalance(null); return; }
    let live = true;
    setBalance(null);
    const qs = counterSessionId ? `?counterSessionId=${encodeURIComponent(counterSessionId)}` : '';
    api<any>(`/parties/${partyId}/balance${qs}`)
      .then((b) => {
        if (!live || !b) return;
        const overallGold = String(b.overall_gold_balance ?? b.gold_balance ?? b.gold ?? '0');
        const overallAmount = String(b.overall_amount_balance ?? b.amount_balance ?? b.amount ?? b.cash_balance ?? '0');
        const hasCounter = b.counter_gold_balance !== null && b.counter_gold_balance !== undefined;
        setBalance({
          gold_balance: hasCounter ? String(b.counter_gold_balance) : overallGold,
          amount_balance: hasCounter ? String(b.counter_amount_balance ?? '0') : overallAmount,
          overall_gold_balance: overallGold,
          overall_amount_balance: overallAmount,
          counter_id: hasCounter ? (b.counter_id ?? null) : null,
          counter_name: hasCounter ? (b.counter_name ?? null) : null,
          counters: Array.isArray(b.counters) ? b.counters : [],
        });
      })
      .catch(() => { if (live) setBalance(null); });
    return () => { live = false; };
  }, [partyId, counterSessionId]);
  return balance;
}
