'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export interface PartyBalance { gold_balance: string; amount_balance: string }

/**
 * Selected party's balance preview (picker-access plan, 16 Dec 2026).
 * The party picker list (?picker=1) carries no balances; the one selected
 * party's balance comes from the single-party picker lookup, gated by the
 * same operation right as the picker itself.
 * Contract assumption for API reconciliation:
 *   GET /parties/:id/balance -> { id, gold_balance, amount_balance }
 * (gold/amount field aliases tolerated.)
 */
export function usePartyBalance(partyId: string): PartyBalance | null {
  const [balance, setBalance] = useState<PartyBalance | null>(null);
  useEffect(() => {
    if (!partyId) { setBalance(null); return; }
    let live = true;
    setBalance(null);
    api<any>(`/parties/${partyId}/balance`)
      .then((b) => {
        if (!live || !b) return;
        setBalance({
          gold_balance: String(b.gold_balance ?? b.gold ?? '0'),
          amount_balance: String(b.amount_balance ?? b.amount ?? b.cash_balance ?? '0'),
        });
      })
      .catch(() => { if (live) setBalance(null); });
    return () => { live = false; };
  }, [partyId]);
  return balance;
}
