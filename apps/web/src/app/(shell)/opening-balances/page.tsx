'use client';
import OpeningBalancesStockPage from '@/components/opening-balances-stock-page';

// Opening Balances (OB) only (owner, 17 Dec 2026): Opening Stock is
// its own page at /opening-stock with its own rights
// (opening_stock.*); this route renders only the Balances section
// under opening_balances.* rights.
export default function OpeningBalancesPage() {
  return <OpeningBalancesStockPage mode="balances" />;
}
