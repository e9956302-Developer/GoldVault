'use client';
import SalesStockItemsPage from '@/components/sales-stock-items-page';

// Sales only (owner, 17 Dec 2026): Stock Items (Tags) is its own
// page at /stock-items with its own rights (stock_items.*);
// this route renders only the Sales section (sales.*).
export default function SalesPage() {
  return <SalesStockItemsPage mode="sales" />;
}
