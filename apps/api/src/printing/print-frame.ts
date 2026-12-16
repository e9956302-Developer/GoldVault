import { escapeHtml } from './template.util';

/**
 * Professional print frame (owner, 16 Dec 2026): EVERY receipt / voucher /
 * payslip / visit summary — platform default, company copy or custom
 * template — is framed with the same header and footer, injected by
 * wrapDocument around the template body:
 *
 *   Header (first page, above the document): company logo (embedded
 *   data URI; omitted cleanly when none is set), company name prominent,
 *   branch name + code, branch address / phone / email (company contact
 *   as fallback), the document title prominent, generated date/time and
 *   generated-by.
 *   Footer (every page): GoldVault icon + "GoldVault" + tagline
 *   "Every gram. Every rupee. Accounted.", generated date/time and
 *   "Page X of Y" via @page margin boxes on A5/A4; a compact in-flow
 *   footer on thermal80 (auto-height paper has no page boxes) and on
 *   screen, where margin boxes do not render.
 *
 * Missing contact fields are omitted — never a blank label.
 */

export const GOLDVAULT_TAGLINE = 'Every gram. Every rupee. Accounted.';

/** Small inline vault-door mark for the footer (gold on navy). */
export const GOLDVAULT_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">' +
  '<rect x="2" y="2" width="20" height="20" rx="4" fill="#1e3a5f"/>' +
  '<circle cx="12" cy="12" r="6.5" fill="none" stroke="#d4a017" stroke-width="2"/>' +
  '<circle cx="12" cy="12" r="1.8" fill="#d4a017"/>' +
  '<path d="M12 5.5v3M12 15.5v3M5.5 12h3M15.5 12h3" stroke="#d4a017" stroke-width="1.6"/>' +
  '</svg>';

const DOC_TITLES: Record<string, string> = {
  gold_cast: 'Gold Cast Receipt',
  gold_cast_jewellery: 'Gold Cast Jewellery Receipt',
  jewellery_order: 'Jewellery Order',
  jewellery_receive: 'Jewellery Receive Receipt',
  gold_cash: 'Gold / Cash Receipt',
  old_gold_purchase: 'Old Gold Purchase Receipt',
  ready_made_sale: 'Sale Invoice',
  repair_job: 'Repair Job Receipt',
  workshop_job: 'Workshop Job Issue',
  workshop_return: 'Workshop Return Receipt',
  melting: 'Melting / Refining Receipt',
  expense: 'Expense Voucher',
  gold_expense: 'Gold Expense Voucher',
  gold_conversion: 'Gold Conversion Receipt',
  stock_conversion: 'Stock Conversion Receipt',
  inter_branch_transfer: 'Inter-Branch Transfer',
  counter_transfer: 'Counter Transfer',
  payslip: 'Salary Payslip',
  visit_summary: 'Customer Visit Summary',
};

/** Prominent document title; Gold/Cash names its direction. */
export function docTitle(docType: string, record?: any): string {
  if (docType === 'gold_cash') {
    if (record?.kind === 'receive') return 'Gold / Cash Receive Receipt';
    if (record?.kind === 'payment') return 'Gold / Cash Payment Receipt';
  }
  return DOC_TITLES[docType]
    ?? docType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** "16 Dec 2026, 5:42 pm" in Pakistan time (the product's home zone). */
export function formatGeneratedAt(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    day: '2-digit', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(date).replace(',', ',');
}

export interface PrintFrameInfo {
  docType: string;
  title: string;
  companyName?: string | null;
  companyTagline?: string | null;
  branchName?: string | null;
  branchCode?: string | null;
  /** Branch contact first, company contact as fallback (resolved by caller). */
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  /** data:image/(png|jpeg|webp);base64,... or null/undefined = no logo. */
  logoDataUri?: string | null;
  generatedAt: string;
  generatedBy?: string | null;
}

const clean = (v?: string | null): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t === '' ? null : t;
};

/** Only a well-formed raster data URI may reach the <img src>. */
export function safeLogoDataUri(uri?: string | null): string | null {
  if (!uri) return null;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(uri) ? uri : null;
}

function contactLine(info: PrintFrameInfo): string | null {
  const parts = [clean(info.address), clean(info.phone), clean(info.email), clean(info.website)]
    .filter((p): p is string => p !== null);
  return parts.length ? parts.join(' · ') : null;
}

export function buildPrintHeader(info: PrintFrameInfo, paperSize: string): string {
  const thermal = paperSize === 'thermal80';
  const logo = safeLogoDataUri(info.logoDataUri);
  const company = clean(info.companyName);
  const branch = [clean(info.branchName), clean(info.branchCode) ? `(${clean(info.branchCode)})` : null]
    .filter(Boolean).join(' ');
  const contact = contactLine(info);
  const generated = `Generated: ${info.generatedAt}${clean(info.generatedBy) ? ` · By: ${clean(info.generatedBy)}` : ''}`;
  return `<header class="gv-head${thermal ? ' gv-thermal' : ''}">
  ${logo ? `<img class="gv-logo" src="${logo}" alt="">` : ''}
  <div class="gv-head-main">
    ${company ? `<div class="gv-company">${escapeHtml(company)}</div>` : ''}
    ${branch ? `<div class="gv-branch">${escapeHtml(branch)}</div>` : ''}
    ${contact ? `<div class="gv-contact">${escapeHtml(contact)}</div>` : ''}
  </div>
  <div class="gv-title">${escapeHtml(info.title)}</div>
  <div class="gv-generated">${escapeHtml(generated)}</div>
</header>`;
}

export function buildPrintFooter(info: PrintFrameInfo, paperSize: string): string {
  const thermal = paperSize === 'thermal80';
  return `<footer class="gv-foot${thermal ? ' gv-thermal' : ''}">
  <span class="gv-brand">${GOLDVAULT_ICON_SVG}<strong>GoldVault</strong><span class="gv-tagline">${escapeHtml(GOLDVAULT_TAGLINE)}</span></span>
  <span class="gv-foot-meta">Generated by GoldVault · ${escapeHtml(info.generatedAt)}</span>
</footer>`;
}

/** CSS for the frame, including @page margin-box footer (A5/A4 print). */
export function printFrameCss(info: PrintFrameInfo, paperSize: string): string {
  const thermal = paperSize === 'thermal80';
  const iconUri = `data:image/svg+xml;base64,${Buffer.from(GOLDVAULT_ICON_SVG).toString('base64')}`;
  // Margin boxes: brand + tagline left, generated centre, page X of Y
  // right. Text is CSS-escaped (quotes/backslashes) — values are ours
  // plus the generated timestamp, never free user text.
  const cssText = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const marginBoxes = thermal ? '' : `
@page {
  @bottom-left { content: url("${iconUri}") " GoldVault · ${cssText(GOLDVAULT_TAGLINE)}"; font-family: sans-serif; font-size: 8pt; color: #57534e; vertical-align: middle; }
  @bottom-center { content: "Generated by GoldVault · ${cssText(info.generatedAt)}"; font-family: sans-serif; font-size: 8pt; color: #57534e; vertical-align: middle; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: sans-serif; font-size: 8pt; color: #57534e; vertical-align: middle; }
}
@media print { .gv-foot { display: none; } }`;
  return `
.gv-head { text-align: center; border-bottom: 2px solid #b45309; padding-bottom: 6px; margin-bottom: 8px; }
.gv-logo { max-height: 14mm; max-width: 40mm; object-fit: contain; }
.gv-company { font-size: 20px; font-weight: 700; letter-spacing: .03em; color: #1e3a5f; line-height: 1.15; }
.gv-branch { font-size: 11.5px; font-weight: 600; color: #44403c; margin-top: 1px; }
.gv-contact { font-size: 10.5px; color: #57534e; margin-top: 1px; }
.gv-title { margin-top: 6px; font-size: 15px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: #92400e; }
.gv-generated { font-size: 9.5px; color: #78716c; margin-top: 2px; text-align: right; }
.gv-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; border-top: 1px solid #d6d3d1; margin-top: 10px; padding-top: 4px; font-size: 9.5px; color: #57534e; }
.gv-brand { display: inline-flex; align-items: center; gap: 4px; }
.gv-brand strong { color: #1e3a5f; }
.gv-tagline { color: #92400e; }
.gv-head.gv-thermal { padding-bottom: 4px; margin-bottom: 6px; }
.gv-head.gv-thermal .gv-logo { max-height: 10mm; max-width: 30mm; }
.gv-head.gv-thermal .gv-company { font-size: 15px; }
.gv-head.gv-thermal .gv-branch { font-size: 10px; }
.gv-head.gv-thermal .gv-contact { font-size: 9px; overflow-wrap: anywhere; }
.gv-head.gv-thermal .gv-title { font-size: 12px; letter-spacing: .08em; margin-top: 4px; }
.gv-head.gv-thermal .gv-generated { font-size: 8.5px; text-align: center; }
.gv-foot.gv-thermal { flex-direction: column; gap: 1px; text-align: center; font-size: 8.5px; margin-top: 8px; }
${marginBoxes}`;
}

/** Frame info from a voucherData record (contact fallback resolved here). */
export function frameInfoFromRecord(docType: string, record: any, generatedAt: Date): PrintFrameInfo {
  const pick = (branchVal: any, companyVal: any) => clean(branchVal) ?? clean(companyVal);
  return {
    docType,
    title: docTitle(docType, record),
    companyName: record?.company_name ?? null,
    companyTagline: record?.company_tagline ?? null,
    branchName: record?.branch_name ?? null,
    branchCode: record?.branch_code ?? null,
    address: pick(record?.branch_address, record?.company_address),
    phone: pick(record?.branch_phone, record?.company_phone),
    email: pick(record?.branch_email, record?.company_email),
    website: clean(record?.company_website),
    logoDataUri: record?.company_logo_data_uri ?? null,
    generatedAt: formatGeneratedAt(generatedAt),
    generatedBy: record?.generated_by ?? null,
  };
}
