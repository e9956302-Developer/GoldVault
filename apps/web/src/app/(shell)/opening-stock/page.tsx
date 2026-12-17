'use client';
import OpeningBalancesStockPage from '@/components/opening-balances-stock-page';

// Opening Stock (OS) only (owner, 17 Dec 2026): Opening Balances is
// its own page at /opening-balances with its own rights
// (opening_balances.*); this route renders only the Stock section
// under opening_stock.* rights.
export default function OpeningStockPage() {
  return <OpeningBalancesStockPage mode="stock" />;
}
