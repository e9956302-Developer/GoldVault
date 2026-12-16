'use client';
import SalesStockItemsPage from '@/components/sales-stock-items-page';

// Stock Items (Tags) only (owner, 17 Dec 2026): Sales is its own
// page at /sales with its own rights (sales.*); this route
// renders only the Stock Items (Tags) section (stock_items.*).
export default function StockItemsPage() {
  return <SalesStockItemsPage mode="stock-items" />;
}
