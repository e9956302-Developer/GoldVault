'use client';

// Print action (owner, 14 Dec 2026; pop-up + paper tabs 16 Dec
// 2026): one Print button for every transaction family, opening the
// centred print pop-up — Thermal tab selected by default, A5 beside
// it, A4 retained as third tab (templates already offered it).
// Switching tab re-renders the same document at that paper size via
// GET /print/voucher/:docType/:id?paper=thermal80|A5|A4; the server
// resolves the branch template (company fallback, then platform
// default) and frames it with the professional header/footer scaled
// to the chosen paper. Colour/icon come from the shared
// ACTION_REGISTRY ('print'), so Print looks identical everywhere.
//
// docType values are the printing API's voucher types, covering
// every transaction family including expenses, conversions,
// transfers, payslips and visit summaries.
import { useState } from 'react';
import { apiRaw } from '@/lib/api';
import { ActionButton } from './record-actions';
import { PrintPopup, type PrintPaper } from './print-popup';
import { hasActionRight, useMyRevokedRights, useMyRights } from './permission-matrix';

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
  visitSummary: 'visit_summary',
} as const;

export type PrintDocType = (typeof PRINT_DOC_TYPES)[keyof typeof PRINT_DOC_TYPES];

export function printHref(docType: string, id: string): string {
  return `/print/${encodeURIComponent(docType)}/${encodeURIComponent(id)}`;
}

const DOC_PAGE_KEY: Record<string, string> = {
  gold_cast: 'gold_cast', gold_cast_jewellery: 'gold_cast_jewellery',
  jewellery_order: 'jewellery_order', jewellery_receive: 'jewellery_receive',
  gold_cash: 'gold_cash', old_gold_purchase: 'old_gold_purchase',
  ready_made_sale: 'ready_made_sales.counter', repair_job: 'repair_jobs',
  workshop_job: 'workshop.job_cards', workshop_return: 'workshop.job_cards',
  melting: 'melting_refining', expense: 'expenses', gold_expense: 'expenses',
  gold_conversion: 'gold_conversion', stock_conversion: 'stock_conversion',
  inter_branch_transfer: 'inter_branch_transfer', counter_transfer: 'counter_transfer',
  payslip: 'hr_payroll.payroll', visit_summary: 'visits',
};

export function PrintButton({ docType, id, disabled, pageKey, label = 'Print', title }: {
  docType: PrintDocType | string;
  id: string;
  disabled?: boolean;
  /** Direction page key override (gold_cash.receive / .payment). */
  pageKey?: string;
  label?: string;
  /** Pop-up title; defaults to "Print". */
  title?: string;
}) {
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const [open, setOpen] = useState(false);
  // Hidden when the Print action is not granted for this page.
  if (!hasActionRight(rights, pageKey ?? DOC_PAGE_KEY[docType] ?? docType, 'print', revoked)) return null;
  return (
    <>
      <ActionButton action="print" disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </ActionButton>
      {open && (
        <PrintPopup
          title={title ?? 'Print'}
          papers={['thermal80', 'A5', 'A4']}
          onClose={() => setOpen(false)}
          loadHtml={async (paper: PrintPaper) => {
            const res = await apiRaw(
              `/print/voucher/${encodeURIComponent(docType)}/${encodeURIComponent(id)}?paper=${paper}`,
            );
            return res.text();
          }}
        />
      )}
    </>
  );
}
