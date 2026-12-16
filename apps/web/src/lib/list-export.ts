// List export/print core (owner, 16 Dec 2026): every History/Existing
// tab can Export to Excel (.xlsx) and Print its records — only the
// rows matching the entered search/filter criteria, or all records
// when no criteria are entered (never just the visible page).
// Output is clean: company, title, date, criteria, proper columns and
// totals — no dashboard cards, menus or buttons. Numbers stay numbers
// in Excel (gold/weight max 3dp, money integer rupees), dates stay
// dates. No third-party spreadsheet library: a real OOXML workbook is
// written directly (stored ZIP entries + sheet XML).

export type ListColumnKind = 'text' | 'gold' | 'money' | 'count' | 'date' | 'percent' | 'decimal';

export interface ListColumn<T> {
  header: string;
  value: (row: T) => string | number | Date | null | undefined;
  kind?: ListColumnKind;
  /** Include this column in the totals row (numeric kinds only). */
  total?: boolean;
  /** Excel column width in characters. */
  width?: number;
}

export interface ListExportMeta {
  companyName: string;
  title: string;
  /** Human-readable criteria, e.g. `Search: "ring"`; empty = all records. */
  criteria?: string;
  /** Printed/exported moment; defaults to now. */
  at?: Date;
  // Professional header/footer (owner, 16 Dec 2026). All optional so
  // every existing caller keeps working unchanged; absent fields are
  // omitted cleanly — never blank labels, never a broken logo image.
  /** Company logo as a data URL (PNG/JPEG/WebP/GIF/SVG); empty = placeholder box in print. */
  companyLogoDataUrl?: string | null;
  branchName?: string | null;
  branchCode?: string | null;
  branchAddress?: string | null;
  branchPhone?: string | null;
  branchEmail?: string | null;
  companyAddress?: string | null;
  companyPhone?: string | null;
  companyEmail?: string | null;
  companyWebsite?: string | null;
  /** Display name of the signed-in user generating the export/print. */
  generatedBy?: string | null;
  /** e.g. "Main Branch" or "All branches" when the list is scoped. */
  branchScope?: string | null;
}

export const GOLDVAULT_TAGLINE = 'Every gram. Every rupee. Accounted.';

function clean(v?: string | null): string {
  return (v ?? '').trim();
}

/** Branch line, e.g. "Main Branch (MB-001)"; empty when unknown. */
export function branchLine(meta: ListExportMeta): string {
  const name = clean(meta.branchName);
  const code = clean(meta.branchCode);
  if (name && code) return `${name} (${code})`;
  return name || code;
}

/** Address line (branch first, company as fallback); empty when unset. */
export function addressLine(meta: ListExportMeta): string {
  return clean(meta.branchAddress) || clean(meta.companyAddress);
}

/** Contact line: phone · email · website, duplicates removed. */
export function contactLine(meta: ListExportMeta): string {
  const parts = [
    clean(meta.branchPhone) || clean(meta.companyPhone),
    clean(meta.branchEmail) || clean(meta.companyEmail),
    clean(meta.companyWebsite),
  ].filter(Boolean);
  return [...new Set(parts)].join(' · ');
}

const NUMERIC_KINDS: ListColumnKind[] = ['gold', 'money', 'count', 'percent', 'decimal'];

export function isNumericKind(kind?: ListColumnKind): boolean {
  return !!kind && NUMERIC_KINDS.includes(kind);
}

/** Round per the owner's numeric rule: gold/weight/decimal max 3dp, money/count integer. */
export function roundForKind(value: number, kind?: ListColumnKind): number {
  if (!Number.isFinite(value)) return 0;
  if (kind === 'money' || kind === 'count') return Math.round(value);
  return Math.round(value * 1000) / 1000;
}

export function cellNumber<T>(col: ListColumn<T>, row: T): number | null {
  const v = col.value(row);
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? roundForKind(n, col.kind) : null;
}

export function cellDate<T>(col: ListColumn<T>, row: T): Date | null {
  const v = col.value(row);
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function cellText<T>(col: ListColumn<T>, row: T): string {
  const v = col.value(row);
  if (v === null || v === undefined) return '';
  if (col.kind === 'date') {
    const d = cellDate(col, row);
    return d ? formatDate(d) : String(v);
  }
  if (isNumericKind(col.kind)) {
    const n = cellNumber(col, row);
    if (n === null) return String(v);
    return formatNumber(n, col.kind);
  }
  return v instanceof Date ? formatDate(v) : String(v);
}

export function formatNumber(n: number, kind?: ListColumnKind): string {
  if (kind === 'gold' || kind === 'decimal') {
    return n.toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  }
  if (kind === 'percent') {
    return `${n.toLocaleString('en-PK', { maximumFractionDigits: 3 })}%`;
  }
  return Math.round(n).toLocaleString('en-PK');
}

export function formatDate(d: Date): string {
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDateTime(d: Date): string {
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${formatDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Totals per column (null where the column has no total). */
export function columnTotals<T>(columns: ListColumn<T>[], rows: T[]): (number | null)[] {
  return columns.map((col) => {
    if (!col.total || !isNumericKind(col.kind)) return null;
    let sum = 0;
    for (const row of rows) sum += cellNumber(col, row) ?? 0;
    return roundForKind(sum, col.kind);
  });
}

export function hasTotals<T>(columns: ListColumn<T>[]): boolean {
  return columns.some((c) => c.total && isNumericKind(c.kind));
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Inline GoldVault vault-wheel mark for the print footer. Inline SVG
 *  (not a /brand path): the print window is an about:blank document
 *  written with document.write, so relative URLs are unreliable there
 *  and an external file could 404 — inline always renders. */
export const GOLDVAULT_ICON_SVG = `<svg viewBox="0 0 240 240" width="22" height="22" aria-hidden="true" focusable="false"><defs><radialGradient id="gv-print-gold" cx="38%" cy="30%"><stop offset="0%" stop-color="#fff3c4"/><stop offset="38%" stop-color="#e3c15c"/><stop offset="72%" stop-color="#a8842a"/><stop offset="100%" stop-color="#66500f"/></radialGradient></defs><circle cx="120" cy="120" r="86" fill="#0f1e3a"/><circle cx="120" cy="120" r="80" fill="none" stroke="url(#gv-print-gold)" stroke-width="10"/><circle cx="120" cy="120" r="54" fill="none" stroke="url(#gv-print-gold)" stroke-width="9"/><g stroke="#e8cf7a" stroke-width="11" stroke-linecap="round"><line x1="150" y1="120" x2="196" y2="120"/><line x1="141" y1="141" x2="174" y2="174"/><line x1="120" y1="150" x2="120" y2="196"/><line x1="99" y1="141" x2="66" y2="174"/><line x1="90" y1="120" x2="44" y2="120"/><line x1="99" y1="99" x2="66" y2="66"/><line x1="120" y1="90" x2="120" y2="44"/><line x1="141" y1="99" x2="174" y2="66"/></g><circle cx="120" cy="120" r="28" fill="url(#gv-print-gold)" stroke="#4a3808" stroke-width="3"/><circle cx="120" cy="120" r="7" fill="#4a3808"/></svg>`;

/** Only embeddable logo sources: data URLs and absolute http(s) URLs.
 *  Anything else (relative path, junk) becomes the placeholder box, so
 *  the print header never shows a broken image. */
function safeLogoSrc(meta: ListExportMeta): string {
  const src = clean(meta.companyLogoDataUrl);
  if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(src)) return src;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(src)) return src;
  return '';
}

/** Clean standalone print document: white always, no app chrome.
 *  Professional header (company logo/name, branch, address/contact,
 *  prominent report title, generated meta, criteria) and a GoldVault
 *  footer repeated on every printed page: a position:fixed footer
 *  (Chrome/Edge repeat it per page) inside the @page bottom margin,
 *  plus @page margin boxes carrying "Page X of Y" counters where the
 *  browser supports them. */
export type ListPrintPaper = 'thermal80' | 'A5' | 'A4';

/** Paper-aware list print (owner, 16 Dec 2026): Thermal (80mm,
 *  compact stacked header, small type, columns wrap) and A5 beside
 *  the existing A4. Header/footer/tagline on every paper. */
export function buildPrintHtml<T>(meta: ListExportMeta, columns: ListColumn<T>[], rows: T[], paper: ListPrintPaper = 'A4'): string {
  const at = meta.at ?? new Date();
  const totals = columnTotals(columns, rows);
  const showTotals = hasTotals(columns);
  const head = columns.map((c) =>
    `<th class="${isNumericKind(c.kind) ? 'num' : ''}">${esc(c.header)}</th>`).join('');
  const body = rows.map((row) => `<tr>${columns.map((c) =>
    `<td class="${isNumericKind(c.kind) ? 'num' : ''}">${esc(cellText(c, row))}</td>`).join('')}</tr>`).join('');
  const totalsRow = showTotals
    ? `<tr class="totals">${columns.map((c, i) => {
        if (i === 0 && totals[0] === null) return '<td class="total-label">Total</td>';
        const t = totals[i];
        return `<td class="num">${t === null ? '' : esc(formatNumber(t, c.kind))}</td>`;
      }).join('')}</tr>`
    : '';
  // Repeating footer spacer: reserves room at the foot of every
  // printed page so the fixed GoldVault footer never overlaps rows.
  const spacer = `<tfoot><tr><td class="spacer" colspan="${Math.max(1, columns.length)}"></td></tr></tfoot>`;
  const criteria = meta.criteria?.trim()
    ? `Criteria: ${esc(meta.criteria.trim())}`
    : 'All records';
  const logo = safeLogoSrc(meta);
  const logoHtml = logo
    ? `<img class="logo" src="${esc(logo)}" alt="${esc(meta.companyName)} logo">`
    : '<span class="logo logo-empty" role="img" aria-label="No company logo added"></span>';
  const branch = branchLine(meta);
  const address = addressLine(meta);
  const contact = contactLine(meta);
  const generatedBy = clean(meta.generatedBy);
  const scope = clean(meta.branchScope);
  const metaBits = [
    `Generated: ${formatDateTime(at)}`,
    generatedBy ? `Generated by: ${generatedBy}` : '',
    scope ? `Branch scope: ${scope}` : '',
    `${rows.length} record${rows.length === 1 ? '' : 's'}`,
  ].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
  const thermal = paper === 'thermal80';
  const landscape = paper === 'A4' ? columns.length >= 8 : paper === 'A5' && columns.length >= 6;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(meta.title)} — ${esc(meta.companyName)}</title>
<style>
  * { box-sizing: border-box; }
  html { background: #ffffff; }
  body { margin: 0; padding: 1.25rem 1.25rem 4.5rem; background: #ffffff; color: #14213d;
    font-family: Arial, Helvetica, sans-serif; font-size: 0.8125rem; }
  .head { display: flex; gap: 1rem; align-items: center;
    border-bottom: 0.1875rem solid #c9a227; padding-bottom: 0.625rem; }
  .logo { width: 4rem; height: 4rem; flex: 0 0 auto; object-fit: contain; }
  .logo-empty { display: inline-block; border: 0.0625rem dashed #b9c0cf;
    border-radius: 0.375rem; background: #f6f7fa; }
  .company { font-size: 1.375rem; font-weight: 700; color: #0f1e3a; line-height: 1.15; }
  .branch { font-size: 0.9375rem; font-weight: 700; color: #7a5c00; margin-top: 0.125rem; }
  .addr, .contact { color: #3d4a63; margin-top: 0.125rem; }
  .title { font-size: 1.625rem; font-weight: 700; color: #0f1e3a;
    margin: 0.75rem 0 0; line-height: 1.15; }
  .meta { color: #3d4a63; margin-top: 0.25rem; }
  .criteria { color: #3d4a63; margin-top: 0.125rem; }
  table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
  th, td { border: 1px solid #b9c0cf; padding: 0.25rem 0.4375rem; text-align: left;
    vertical-align: top; overflow-wrap: anywhere; }
  th { background: #0f1e3a; color: #ffffff; font-weight: 700;
    border-color: #0f1e3a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  tbody tr:nth-child(even) td { background: #f6f3e8;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  tr.totals td { font-weight: 700; background: #f0ead6; color: #0f1e3a;
    border-top: 0.125rem solid #c9a227;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  thead { display: table-header-group; }
  tfoot { display: none; }
  td.spacer { border: none; padding: 0; background: #ffffff; }
  tr { page-break-inside: avoid; }
  .gv-footer { display: flex; align-items: center; gap: 0.5rem;
    border-top: 0.125rem solid #c9a227; padding-top: 0.375rem; color: #0f1e3a; }
  .gv-footer .brand { font-weight: 700; }
  .gv-footer .tagline { color: #7a5c00; font-style: italic; }
  .gv-footer .gen { margin-left: auto; color: #3d4a63; font-size: 0.6875rem;
    text-align: right; }
  ${thermal ? `
  body { padding: 0.5rem 0.5rem 3rem; font-size: 0.625rem; }
  .head { flex-direction: column; align-items: center; text-align: center; gap: 0.25rem; }
  .logo { width: 2.25rem; height: 2.25rem; }
  .company { font-size: 1rem; }
  .branch { font-size: 0.75rem; }
  .title { font-size: 1rem; text-align: center; }
  .meta, .criteria { font-size: 0.5625rem; text-align: center; }
  table { table-layout: fixed; font-size: 0.5625rem; }
  th, td { padding: 0.125rem 0.1875rem; overflow-wrap: anywhere; word-break: break-word; }
  td.num, th.num { white-space: normal; }
  .gv-footer { flex-direction: column; gap: 0.125rem; text-align: center; font-size: 0.5625rem; }
  .gv-footer .gen { margin-left: 0; text-align: center; }
  ` : paper === 'A5' ? `
  body { padding: 0.75rem 0.75rem 3.5rem; font-size: 0.6875rem; }
  .logo { width: 2.75rem; height: 2.75rem; }
  .company { font-size: 1.125rem; }
  .title { font-size: 1.25rem; }
  th, td { padding: 0.1875rem 0.3125rem; }
  ` : ''}
  @page {
    size: ${thermal ? '80mm auto' : `${paper} ${landscape ? 'landscape' : 'portrait'}`};
    margin: ${thermal ? '4mm' : paper === 'A5' ? '8mm 8mm 12mm' : '12mm 12mm 16mm'};
    @bottom-right { content: "Page " counter(page) " of " counter(pages);
      font-family: Arial, Helvetica, sans-serif; font-size: 7.5pt; color: #3d4a63; }
  }
  @media screen {
    .gv-footer { margin-top: 1.5rem; }
  }
  @media print {
    body { padding: 0; }
    /* Fixed footer repeats on every printed page at the foot of the
       content area; the repeating tfoot spacer reserves its room so
       it never overlaps rows, and the @page margin box above adds
       "Page X of Y" in browsers that support margin boxes (Chrome/
       Edge do; where unsupported this footer still prints, without
       page numbers). */
    tfoot { display: table-footer-group; }
    td.spacer { height: ${thermal ? '14mm' : '11mm'}; }
    .gv-footer { position: fixed; left: 0; right: 0; bottom: 0; background: #ffffff; }
  }
</style></head><body>
<header class="head">
  ${logoHtml}
  <div>
    <div class="company">${esc(meta.companyName)}</div>
    ${branch ? `<div class="branch">${esc(branch)}</div>` : ''}
    ${address ? `<div class="addr">${esc(address)}</div>` : ''}
    ${contact ? `<div class="contact">${esc(contact)}</div>` : ''}
  </div>
</header>
<div class="title">${esc(meta.title)}</div>
<div class="meta">${metaBits}</div>
<div class="criteria">${criteria}</div>
<table><thead><tr>${head}</tr></thead><tbody>${body}${totalsRow}</tbody>${spacer}</table>
<footer class="gv-footer">${GOLDVAULT_ICON_SVG}<span><span class="brand">GoldVault</span> <span class="tagline">${GOLDVAULT_TAGLINE}</span></span><span class="gen">Generated by GoldVault · ${esc(formatDateTime(at))}</span></footer>
</body></html>`;
}

// ---- Minimal real .xlsx (OOXML) writer --------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP archive with stored (uncompressed) entries — valid for OOXML. */
export function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = enc.encode(file.name);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.length, true);
    local.setUint32(22, file.data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, file.data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, file.data.length, true);
    cen.setUint32(24, file.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + file.data.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let pos = 0;
  for (const c of all) { out.set(c, pos); pos += c.length; }
  return out;
}

function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/** Excel serial date (1900 system, with the historical leap-year bug). */
export function excelSerial(d: Date): number {
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(),
    d.getHours(), d.getMinutes(), d.getSeconds());
  return utc / 86400000 + 25569;
}

// Style indexes in styles.xml below (0-13 legacy, 14+ professional header/footer).
const STYLE = { plain: 0, title: 1, meta: 2, header: 3, gold: 4, money: 5, count: 6, date: 7, percent: 8, totalGold: 9, totalMoney: 10, totalCount: 11, totalPercent: 12, totalLabel: 13, company: 14, branch: 15, contact: 16, reportTitle: 17, footerBrand: 18, footerGen: 19 };

function styleFor(kind: ListColumnKind | undefined, total: boolean): number {
  switch (kind) {
    case 'gold': case 'decimal': return total ? STYLE.totalGold : STYLE.gold;
    case 'money': return total ? STYLE.totalMoney : STYLE.money;
    case 'count': return total ? STYLE.totalCount : STYLE.count;
    case 'percent': return total ? STYLE.totalPercent : STYLE.percent;
    case 'date': return STYLE.date;
    default: return STYLE.plain;
  }
}

interface LogoImage { ext: 'png' | 'jpg'; bytes: Uint8Array; width: number; height: number }

/** Decode a PNG/JPEG logo data URL for embedding in the workbook.
 *  WebP/GIF/SVG logos still print (print HTML) but are not embedded
 *  in Excel — OOXML drawing parts here cover PNG/JPEG only. Returns
 *  null for anything undecodable, oversized or dimension-less, in
 *  which case the Excel header is text-only (never a broken image). */
export function parseLogoDataUrl(dataUrl?: string | null): LogoImage | null {
  const m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/.exec(clean(dataUrl));
  if (!m) return null;
  let bytes: Uint8Array;
  try {
    const bin = atob(m[2]);
    if (bin.length === 0 || bin.length > 2 * 1024 * 1024) return null;
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  } catch { return null; }
  if (m[1] === 'png') {
    if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = dv.getUint32(16); const height = dv.getUint32(20);
    return width > 0 && height > 0 ? { ext: 'png', bytes, width, height } : null;
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  // Scan JPEG markers for a Start-Of-Frame segment carrying dimensions.
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width > 0 && height > 0 ? { ext: 'jpg', bytes, width, height } : null;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

export function buildXlsx<T>(meta: ListExportMeta, columns: ListColumn<T>[], rows: T[]): Uint8Array {
  const at = meta.at ?? new Date();
  const totals = columnTotals(columns, rows);
  const showTotals = hasTotals(columns);
  const lastCol = colLetter(Math.max(0, columns.length - 1));
  const logo = columns.length >= 2 ? parseLogoDataUrl(meta.companyLogoDataUrl) : null;

  // Professional header rows (merged across all columns; when a logo
  // image is embedded the company block starts in column B so the
  // image anchored at A1 never covers the text).
  const branch = branchLine(meta);
  const address = addressLine(meta);
  const contact = contactLine(meta);
  const generatedBy = clean(meta.generatedBy);
  const scope = clean(meta.branchScope);
  const metaLine = [
    `Generated: ${formatDateTime(at)}`,
    generatedBy ? `Generated by: ${generatedBy}` : '',
    scope ? `Branch scope: ${scope}` : '',
    `${rows.length} record${rows.length === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ');
  const headerBlock: { text: string; style: number; height: number; companyBlock?: boolean }[] = [
    { text: meta.companyName, style: STYLE.company, height: 24, companyBlock: true },
    ...(branch ? [{ text: branch, style: STYLE.branch, height: 16, companyBlock: true }] : []),
    ...(address ? [{ text: address, style: STYLE.contact, height: 15, companyBlock: true }] : []),
    ...(contact ? [{ text: contact, style: STYLE.contact, height: 15, companyBlock: true }] : []),
    { text: meta.title, style: STYLE.reportTitle, height: 28 },
    { text: metaLine, style: STYLE.meta, height: 15 },
    { text: meta.criteria?.trim() ? `Criteria: ${meta.criteria.trim()}` : 'All records', style: STYLE.meta, height: 15 },
  ];
  const headerRow = headerBlock.length + 1;
  const firstDataRow = headerRow + 1;
  const lastDataRow = firstDataRow + rows.length - 1;
  const totalsRow = showTotals ? lastDataRow + 1 : lastDataRow;
  const footerBrandRow = totalsRow + 2; // one blank spacer row
  const footerGenRow = footerBrandRow + 1;

  const textCell = (ref: string, text: string, style: number) =>
    `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
  const numCell = (ref: string, n: number, style: number) =>
    `<c r="${ref}" s="${style}"><v>${n}</v></c>`;

  const merges: string[] = [];
  const sheetRows: string[] = [];
  headerBlock.forEach((h, i) => {
    const r = i + 1;
    const startCol = logo && h.companyBlock ? 'B' : 'A';
    if (columns.length > 1 && startCol !== lastCol) merges.push(`${startCol}${r}:${lastCol}${r}`);
    sheetRows.push(`<row r="${r}" ht="${h.height}" customHeight="1">${textCell(`${startCol}${r}`, h.text, h.style)}</row>`);
  });
  sheetRows.push(`<row r="${headerRow}" ht="20" customHeight="1">${columns.map((c, i) =>
    textCell(`${colLetter(i)}${headerRow}`, c.header, STYLE.header)).join('')}</row>`);

  rows.forEach((row, r) => {
    const rowNum = firstDataRow + r;
    const cells = columns.map((col, i) => {
      const ref = `${colLetter(i)}${rowNum}`;
      if (col.kind === 'date') {
        const d = cellDate(col, row);
        return d ? numCell(ref, excelSerial(d), STYLE.date) : textCell(ref, cellText(col, row), STYLE.plain);
      }
      if (isNumericKind(col.kind)) {
        const n = cellNumber(col, row);
        return n === null ? '' : numCell(ref, n, styleFor(col.kind, false));
      }
      const text = cellText(col, row);
      return text ? textCell(ref, text, STYLE.plain) : '';
    }).join('');
    sheetRows.push(`<row r="${rowNum}">${cells}</row>`);
  });

  if (showTotals) {
    const cells = columns.map((col, i) => {
      const ref = `${colLetter(i)}${totalsRow}`;
      if (i === 0 && totals[0] === null) return textCell(ref, 'Total', STYLE.totalLabel);
      const t = totals[i];
      return t === null ? '' : numCell(ref, t, styleFor(col.kind, true));
    }).join('');
    sheetRows.push(`<row r="${totalsRow}">${cells}</row>`);
  }

  // GoldVault footer rows after the data/totals.
  if (columns.length > 1) {
    merges.push(`A${footerBrandRow}:${lastCol}${footerBrandRow}`);
    merges.push(`A${footerGenRow}:${lastCol}${footerGenRow}`);
  }
  sheetRows.push(`<row r="${totalsRow + 1}" ht="8" customHeight="1"/>`);
  sheetRows.push(`<row r="${footerBrandRow}">${textCell(`A${footerBrandRow}`,
    `GoldVault — ${GOLDVAULT_TAGLINE}`, STYLE.footerBrand)}</row>`);
  sheetRows.push(`<row r="${footerGenRow}">${textCell(`A${footerGenRow}`,
    `Generated by GoldVault · ${formatDateTime(at)}`, STYLE.footerGen)}</row>`);

  const colWidths = columns.map((c) => c.width ?? Math.min(42, Math.max(12, c.header.length + 4)));
  const widths = colWidths.map((w, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const filter = rows.length > 0
    ? `<autoFilter ref="A${headerRow}:${lastCol}${lastDataRow}"/>` : '';
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  const landscape = columns.length >= 8 || colWidths.reduce((a, b) => a + b, 0) > 110;
  // Excel header/footer text: '&' starts a code, so literal '&' doubles;
  // &P/&N are page/pages. XML-escaped on top of that.
  const footerText = esc(
    `&C&"Calibri"&8&K7A5C00 GoldVault — ${GOLDVAULT_TAGLINE.replace(/&/g, '&&')}`
    + ` · Generated by GoldVault · ${formatDateTime(at)} · Page &P of &N`);

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:${lastCol}${footerGenRow}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${firstDataRow}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths}</cols>
<sheetData>${sheetRows.join('')}</sheetData>
${filter}
${mergeXml}
<printOptions horizontalCentered="1"/>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>${footerText}</oddFooter></headerFooter>
${logo ? '<drawing r:id="rId1"/>' : ''}
</worksheet>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3">
<numFmt numFmtId="164" formatCode="#,##0.000"/>
<numFmt numFmtId="165" formatCode="yyyy-mm-dd"/>
<numFmt numFmtId="166" formatCode="0.000&quot;%&quot;"/>
</numFmts>
<fonts count="11">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="13"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FF0F1E3A"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF7A5C00"/><name val="Calibri"/></font>
<font><sz val="10"/><color rgb="FF3D4A63"/><name val="Calibri"/></font>
<font><b/><sz val="18"/><color rgb="FF0F1E3A"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FF0F1E3A"/><name val="Calibri"/></font>
<font><i/><sz val="10"/><color rgb="FF7A5C00"/><name val="Calibri"/></font>
<font><sz val="9"/><color rgb="FF3D4A63"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF0EAD6"/><bgColor rgb="FFF0EAD6"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0F1E3A"/><bgColor rgb="FF0F1E3A"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF6F3E8"/><bgColor rgb="FFF6F3E8"/></patternFill></fill>
</fills>
<borders count="4">
<border/>
<border><top style="thin"><color rgb="FF999999"/></top></border>
<border><bottom style="medium"><color rgb="FFC9A227"/></bottom></border>
<border><top style="medium"><color rgb="FFC9A227"/></top></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="20">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="7" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="2" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="3" fontId="2" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="3" fontId="2" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="166" fontId="2" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="6" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="8" fillId="0" borderId="3" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="10" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const sheetNameRaw = (meta.title || 'Records').slice(0, 31);
  const sheetName = esc(sheetNameRaw);
  const quotedSheet = `'${sheetNameRaw.replace(/'/g, "''")}'`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>
<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">${esc(quotedSheet)}!$${headerRow}:$${headerRow}</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">${esc(quotedSheet)}!$A$1:$${lastCol}$${footerGenRow}</definedName></definedNames>
</workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const enc = new TextEncoder();
  const files: { name: string; data: Uint8Array }[] = [];
  let drawing = ''; let drawingRels = ''; let sheetRels = '';
  if (logo) {
    // Fit inside column A / the company block height, aspect preserved.
    const maxW = Math.max(24, (colWidths[0] ?? 12) * 7);
    const scale = Math.min(maxW / logo.width, 58 / logo.height, 1);
    const cx = Math.round(logo.width * scale * 9525);
    const cy = Math.round(logo.height * scale * 9525);
    drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Company logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
    drawingRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.${logo.ext}"/></Relationships>`;
    sheetRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`;
  }
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${logo ? `<Default Extension="${logo.ext}" ContentType="image/${logo.ext === 'jpg' ? 'jpeg' : 'png'}"/>` : ''}
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${logo ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : ''}
</Types>`;

  files.push(
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) },
    { name: 'xl/styles.xml', data: enc.encode(styles) },
  );
  if (logo) {
    files.push(
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: enc.encode(sheetRels) },
      { name: 'xl/drawings/drawing1.xml', data: enc.encode(drawing) },
      { name: 'xl/drawings/_rels/drawing1.xml.rels', data: enc.encode(drawingRels) },
      { name: `xl/media/image1.${logo.ext}`, data: logo.bytes },
    );
  }
  return zipStored(files);
}

export function exportFileName(title: string, at = new Date()): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'records';
  return `${slug}-${formatDate(at)}.xlsx`;
}
