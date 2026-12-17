'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { WaitState } from '@/components/vault-wheel';

// Legacy combined Openings route (owner, 17 Dec 2026): Opening
// Balances (OB) and Opening Stock (OS) are separate pages now —
// /opening-balances (opening_balances.*) and /opening-stock
// (opening_stock.*). Old links land on the page they named:
// ?type= / ?section= / ?tab= values naming stock (os, stock,
// opening-stock, opening_stock) go to Opening Stock, values naming
// balances (ob, balance(s), opening-balances, opening_balances) go
// to Opening Balances. With no type named, an account granted only
// one of the two pages (revoke-aware) lands on that page; everyone
// else lands on Opening Balances. The shell guard on the target
// route still applies, and a ?tab=create|existing deep link is
// carried across.
const STOCK_WORDS = ['os', 'stock', 'opening-stock', 'opening_stock', 'openingstock'];
const BALANCE_WORDS = ['ob', 'balance', 'balances', 'opening-balance', 'opening-balances', 'opening_balances', 'openingbalances'];

export default function OpeningsRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    let alive = true;
    (async () => {
      const q = new URLSearchParams(window.location.search);
      const named = (q.get('type') ?? q.get('section') ?? '').toLowerCase();
      const tab = (q.get('tab') ?? '').toLowerCase();
      const tabSuffix = tab === 'create' || tab === 'existing' ? `?tab=${tab}` : '';
      let target: string | null = null;
      if (STOCK_WORDS.includes(named) || STOCK_WORDS.includes(tab)) target = '/opening-stock';
      else if (BALANCE_WORDS.includes(named) || BALANCE_WORDS.includes(tab)) target = '/opening-balances';
      if (!target) {
        // No type named: send a single-page account to its page.
        try {
          const me = await api<{ rights?: string[]; revokedRights?: string[] }>('/auth/me');
          const rights = me.rights ?? [];
          const revoked = me.revokedRights ?? [];
          const has = (fam: string) =>
            !revoked.includes(`${fam}.view`)
            && (rights.includes('*') || rights.some((k) => k.startsWith(`${fam}.`)));
          const bal = has('opening_balances');
          const stock = has('opening_stock');
          target = stock && !bal ? '/opening-stock' : '/opening-balances';
        } catch {
          target = '/opening-balances';
        }
      }
      if (alive) router.replace(`${target}${tabSuffix}`);
    })();
    return () => { alive = false; };
  }, [router]);
  return <WaitState size="md" />;
}
