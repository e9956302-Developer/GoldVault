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
import { useRef, useState } from 'react';
import { api, apiRaw } from '@/lib/api';
import {
  buildPrintHtml, buildXlsx, exportFileName,
  type ListColumn, type ListExportMeta,
} from '@/lib/list-export';
import { ActionButton } from './record-actions';
import { hasActionRight, isActionRevoked, useMyRevokedRights, useMyRights } from './permission-matrix';
import { VaultWheel } from './vault-wheel';
import { PrintPopup, type PrintPaper } from './print-popup';

export type { ListColumn };

// Professional header meta (owner, 16 Dec 2026): company + branch
// identity from /company/profile, generated-by from /auth/me, and the
// company logo fetched as a blob and inlined as a data URL (the print
// window is about:blank, so a relative logo path cannot be trusted;
// Excel embeds PNG/JPEG data URLs as a drawing). Fetched once and
// cached; every field is defensive/optional — lane B is adding branch
// address/phone/email, so several field spellings are tolerated and
// anything missing is simply omitted from the header.
type ProfileMeta = Omit<ListExportMeta, 'title' | 'criteria' | 'at'>;

interface BranchFields {
  id?: string; name?: string; code?: string;
  address?: string | null; branch_address?: string | null;
  phone?: string | null; phone_number?: string | null; mobile?: string | null;
  email?: string | null; website?: string | null;
}
interface ProfileShape {
  company?: (BranchFields & {
    logo_attachment_id?: string | null; logo_url?: string | null;
  }) | null;
  branches?: BranchFields[];
  homeBranch?: BranchFields | null;
  // Lane B (migration 0060): company address/phone/email/website,
  // branches[]/homeBranch address/phone/email, and the caller as
  // generatedBy {name, designation}.
  generatedBy?: { name?: string | null; designation?: string | null } | null;
}
interface MeShape {
  name?: string | null; fullName?: string | null; displayName?: string | null;
  email?: string | null;
  branch?: BranchFields | null;
}

const pick = (...vals: (string | null | undefined)[]): string | undefined =>
  vals.map((v) => (v ?? '').trim()).find(Boolean) || undefined;

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

async function fetchLogoDataUrl(company: ProfileShape['company']): Promise<string | null> {
  const attachmentId = company?.logo_attachment_id ?? null;
  const logoUrl = company?.logo_url ?? null;
  if (!attachmentId && !logoUrl) return null;
  try {
    if (!attachmentId && logoUrl && /^https?:\/\//i.test(logoUrl)) {
      // Absolute URL: inline it when CORS allows; otherwise pass the
      // URL through (print shows it; Excel stays text-header only).
      try {
        const res = await fetch(logoUrl);
        if (res.ok) {
          const blob = await res.blob();
          if (blob.type.startsWith('image/')) return await blobToDataUrl(blob);
        }
      } catch { /* fall through to the URL itself */ }
      return logoUrl;
    }
    const base = (logoUrl ?? '/company/logo').replace(/^\/api(?=\/)/, '');
    const path = attachmentId
      ? `${base}${base.includes('?') ? '&' : '?'}v=${encodeURIComponent(attachmentId)}`
      : base;
    const res = await apiRaw(path);
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return await blobToDataUrl(blob);
  } catch {
    return null; // placeholder box in print, text header in Excel
  }
}

let profileMetaCache: Promise<ProfileMeta> | null = null;
function fetchProfileMeta(): Promise<ProfileMeta> {
  if (!profileMetaCache) {
    profileMetaCache = (async (): Promise<ProfileMeta> => {
      const [profile, me] = await Promise.all([
        api<ProfileShape>('/company/profile').catch(() => null),
        api<MeShape>('/auth/me').catch(() => null),
      ]);
      const company = profile?.company ?? null;
      // Home branch carries address/phone/email; a single-branch
      // company (e.g. Owner with no home branch) uses that branch.
      const branch = profile?.homeBranch ?? me?.branch
        ?? (profile?.branches?.length === 1 ? profile.branches[0] : null);
      const genName = pick(profile?.generatedBy?.name);
      const genDesignation = pick(profile?.generatedBy?.designation);
      const companyLogoDataUrl = await fetchLogoDataUrl(company);
      return {
        companyName: pick(company?.name) || 'GoldVault',
        companyLogoDataUrl,
        branchName: pick(branch?.name),
        branchCode: pick(branch?.code),
        branchAddress: pick(branch?.address, branch?.branch_address),
        branchPhone: pick(branch?.phone, branch?.phone_number, branch?.mobile),
        branchEmail: pick(branch?.email),
        companyAddress: pick(company?.address, company?.branch_address),
        companyPhone: pick(company?.phone, company?.phone_number, company?.mobile),
        companyEmail: pick(company?.email),
        companyWebsite: pick(company?.website, branch?.website),
        generatedBy: genName
          ? (genDesignation ? `${genName} (${genDesignation})` : genName)
          : pick(me?.name, me?.fullName, me?.displayName, me?.email),
      };
    })().catch(() => {
      profileMetaCache = null; // retry on the next export/print
      return { companyName: 'GoldVault' };
    });
  }
  return profileMetaCache;
}

export function ListExportButtons<T>({
  title,
  columns,
  rows,
  criteria,
  pageKey,
  companyName,
  branchName,
  branchCode,
  branchAddress,
  branchPhone,
  branchScope,
  generatedBy,
  companyLogoDataUrl,
  fetchRows,
}: {
  title: string;
  columns: ListColumn<T>[];
  /** Rows matching current criteria, or all rows when none entered. */
  rows: T[];
  criteria?: string;
  pageKey?: string;
  companyName?: string;
  /** Optional header overrides; profile/home-branch values fill the rest. */
  branchName?: string;
  branchCode?: string;
  branchAddress?: string;
  branchPhone?: string;
  branchScope?: string;
  generatedBy?: string;
  companyLogoDataUrl?: string | null;
  /** For server-paginated lists: fetch ALL rows matching criteria at export/print time. */
  fetchRows?: () => Promise<T[]>;
}) {
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const [busy, setBusy] = useState<'export' | 'print' | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const printCacheRef = useRef<Promise<{ m: ListExportMeta; printRows: T[] }> | null>(null);
  // Owner rule: page viewers may export/print. An explicit export/print
  // right also qualifies; action rights alone (add/edit/…) do not hide
  // the buttons from someone who can view the list.
  const canView = !pageKey || hasActionRight(rights, pageKey, 'view', revoked);
  // An individual export/print revoke wins even over view access
  // (revoke wins over everything) — otherwise revoking
  // opening_balances.export (17 Dec 2026 separate pages) would leave
  // the Export button standing on the view right alone.
  const canExport = (!pageKey || !isActionRevoked(pageKey, 'export', revoked))
    && (canView || (!!pageKey && hasActionRight(rights, pageKey, 'export', revoked)));
  const canPrint = (!pageKey || !isActionRevoked(pageKey, 'print', revoked))
    && (canView || (!!pageKey && hasActionRight(rights, pageKey, 'print', revoked)));
  if (!canExport && !canPrint) return null;

  async function meta(): Promise<ListExportMeta> {
    const profile = await fetchProfileMeta();
    return {
      ...profile,
      companyName: companyName || profile.companyName,
      branchName: branchName ?? profile.branchName,
      branchCode: branchCode ?? profile.branchCode,
      branchAddress: branchAddress ?? profile.branchAddress,
      branchPhone: branchPhone ?? profile.branchPhone,
      branchScope: branchScope ?? profile.branchScope,
      generatedBy: generatedBy ?? profile.generatedBy,
      companyLogoDataUrl: companyLogoDataUrl ?? profile.companyLogoDataUrl,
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

  // Print pop-up (owner, 16 Dec 2026): Thermal tab by default, A5
  // beside it, A4 retained third (the previous list paper). Rows and
  // header meta are fetched once when the pop-up opens; switching
  // tab re-renders the same rows at that paper size.
  function loadPrintHtml(paper: PrintPaper): Promise<string> {
    if (!printCacheRef.current) {
      printCacheRef.current = (async () => {
        const m = await meta();
        const printRows = fetchRows ? await fetchRows() : rows;
        return { m, printRows };
      })();
    }
    return printCacheRef.current.then(({ m, printRows }) => buildPrintHtml(m, columns, printRows, paper));
  }

  return (
    <span
      className="gv-list-export"
      style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}
    >
      {busy && <VaultWheel size="sm" label="Preparing Excel file" />}
      {canExport && (
        <ActionButton action="export" onClick={onExport} disabled={busy !== null}>
          Export to Excel
        </ActionButton>
      )}
      {canPrint && (
        <ActionButton action="print" onClick={() => setPrintOpen(true)} disabled={busy !== null}>
          Print
        </ActionButton>
      )}
      {printOpen && (
        <PrintPopup
          title={title}
          papers={['thermal80', 'A5', 'A4']}
          loadHtml={loadPrintHtml}
          onClose={() => { setPrintOpen(false); printCacheRef.current = null; }}
        />
      )}
    </span>
  );
}
