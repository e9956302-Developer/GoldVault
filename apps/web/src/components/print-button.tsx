'use client';

// Print action (owner, 14 Dec 2026): one Print button for every
// transaction family, opening the print preview route in a new tab.
// The preview renders the branch's own template (company fallback,
// then platform default — resolved server-side) at its exact paper
// size. Colour/icon come from the shared ACTION_REGISTRY ('print'),
// so Print looks identical on every page, row and Details pop-up.
//
// docType values are the printing API's voucher types
// (GET /print/voucher/:docType/:id), covering every transaction
// family including expenses, conversions and transfers.
import { ActionButton } from './record-actions';

export const PRINT_DOC_TYPES = {
  goldCast: 'gold_cast',
  goldCastJewellery: 'gold_cast_jewellery',
  jewelleryOrder: 'jewellery_order',
  jewelleryReceive: 'jewellery_receive',
  goldCash: 'gold_cash',
  oldGoldPurchase: 'old_gold_purchase',
  readyMadeSale: 'ready_made_sale',
  repairJob: 'repair_job',
  workshopJob: 'workshop_job',
  workshopReturn: 'workshop_return',
  melting: 'melting',
  expense: 'expense',
  goldExpense: 'gold_expense',
  goldConversion: 'gold_conversion',
  stockConversion: 'stock_conversion',
  interBranchTransfer: 'inter_branch_transfer',
  counterTransfer: 'counter_transfer',
  payslip: 'payslip',
} as const;

export type PrintDocType = (typeof PRINT_DOC_TYPES)[keyof typeof PRINT_DOC_TYPES];

export function printHref(docType: string, id: string): string {
  return `/print/${encodeURIComponent(docType)}/${encodeURIComponent(id)}`;
}

export function PrintButton({ docType, id, disabled }: {
  docType: PrintDocType | string;
  id: string;
  disabled?: boolean;
}) {
  return (
    <ActionButton
      action="print"
      disabled={disabled}
      onClick={() => window.open(printHref(docType, id), '_blank', 'noopener')}
    >
      Print
    </ActionButton>
  );
}
