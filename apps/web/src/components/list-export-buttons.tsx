'use client';

// Export to Excel + Print for every History/Existing list (owner,
// 16 Dec 2026). The page passes the rows matching its current
// search/filter criteria (all records when no criteria are entered —
// never just the visible page) and the list's columns. Output is
// clean: company, title, date, criteria, columns, totals; no
// dashboard cards, menus or buttons. Print is white even in dark
// mode. Rights: with a pageKey, each button follows that page's
// export/print permission (legacy viewers keep both); without one,
// the buttons render wherever the gated list itself renders.
import { useState } from 'react';
import { api } from '@/lib/api';
import {
  buildPrintHtml, buildXlsx, exportFileName,
  type ListColumn,
} from '@/lib/list-export';
import { ActionButton } from './record-actions';
import { hasActionRight, useMyRights } from './permission-matrix';
import { VaultWheel } from './vault-wheel';

export type { ListColumn };

let companyNameCache: Promise<string> | null = null;
function fetchCompanyName(): Promise<string> {
  if (!companyNameCache) {
    companyNameCache = api<{ company?: { name?: string } | null }>('/company/profile')
      .then((p) => p.company?.name || 'GoldVault')
      .catch(() => 'GoldVault');
  }
  return companyNameCache;
}

export function ListExportButtons<T>({
  title,
  columns,
  rows,
  criteria,
  pageKey,
  companyName,
  fetchRows,
}: {
  title: string;
  columns: ListColumn<T>[];
  /** Rows matching current criteria, or all rows when none entered. */
  rows: T[];
  criteria?: string;
  pageKey?: string;
  companyName?: string;
  /** For server-paginated lists: fetch ALL rows matching criteria at export/print time. */
  fetchRows?: () => Promise<T[]>;
}) {
  const rights = useMyRights();
  const [busy, setBusy] = useState<'export' | 'print' | null>(null);
  // Owner rule: page viewers may export/print. An explicit export/print
  // right also qualifies; action rights alone (add/edit/…) do not hide
  // the buttons from someone who can view the list.
  const canView = !pageKey || hasActionRight(rights, pageKey, 'view');
  const canExport = canView || (!!pageKey && hasActionRight(rights, pageKey, 'export'));
  const canPrint = canView || (!!pageKey && hasActionRight(rights, pageKey, 'print'));
  if (!canExport && !canPrint) return null;

  async function meta() {
    return {
      companyName: companyName || (await fetchCompanyName()),
      title,
      criteria,
      at: new Date(),
    };
  }

  async function onExport() {
    if (busy) return;
    setBusy('export');
    try {
      const m = await meta();
      // Let the vault wheel paint before the synchronous build.
      await new Promise((r) => setTimeout(r, 30));
      const exportRows = fetchRows ? await fetchRows() : rows;
      const bytes = buildXlsx(m, columns, exportRows);
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(title, m.at);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally {
      setBusy(null);
    }
  }

  async function onPrint() {
    if (busy) return;
    setBusy('print');
    try {
      const m = await meta();
      await new Promise((r) => setTimeout(r, 30));
      const printRows = fetchRows ? await fetchRows() : rows;
      const html = buildPrintHtml(m, columns, printRows);
      const win = window.open('', '_blank');
      if (!win) return;
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      // Print once the clean view has laid out.
      setTimeout(() => { try { win.print(); } catch { /* user can print manually */ } }, 250);
    } finally {
      setBusy(null);
    }
  }

  return (
    <span
      className="gv-list-export"
      style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}
    >
      {busy && <VaultWheel size="sm" label={busy === 'export' ? 'Preparing Excel file' : 'Preparing print view'} />}
      {canExport && (
        <ActionButton action="export" onClick={onExport} disabled={busy !== null}>
          Export to Excel
        </ActionButton>
      )}
      {canPrint && (
        <ActionButton action="print" onClick={onPrint} disabled={busy !== null}>
          Print
        </ActionButton>
      )}
    </span>
  );
}
