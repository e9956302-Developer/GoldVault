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

/** Clean standalone print document: white always, no app chrome. */
export function buildPrintHtml<T>(meta: ListExportMeta, columns: ListColumn<T>[], rows: T[]): string {
  const at = meta.at ?? new Date();
  const totals = columnTotals(columns, rows);
  const showTotals = hasTotals(columns);
  const head = columns.map((c) =>
    `<th class="${isNumericKind(c.kind) ? 'num' : ''}">${esc(c.header)}</th>`).join('');
  const body = rows.map((row) => `<tr>${columns.map((c) =>
    `<td class="${isNumericKind(c.kind) ? 'num' : ''}">${esc(cellText(c, row))}</td>`).join('')}</tr>`).join('');
  const foot = showTotals
    ? `<tfoot><tr>${columns.map((c, i) => {
        if (i === 0 && totals[0] === null) return '<td class="total-label">Total</td>';
        const t = totals[i];
        return `<td class="num">${t === null ? '' : esc(formatNumber(t, c.kind))}</td>`;
      }).join('')}</tr></tfoot>`
    : '';
  const criteria = meta.criteria?.trim()
    ? `<div class="meta">Criteria: ${esc(meta.criteria.trim())}</div>`
    : '<div class="meta">All records</div>';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(meta.title)} — ${esc(meta.companyName)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 1.25rem; background: #ffffff; color: #111111;
    font-family: Arial, Helvetica, sans-serif; font-size: 0.8125rem; }
  .company { font-size: 1.125rem; font-weight: 700; }
  .title { font-size: 1rem; font-weight: 700; margin-top: 0.125rem; }
  .meta { color: #444444; margin-top: 0.125rem; }
  table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
  th, td { border: 1px solid #999999; padding: 0.25rem 0.4375rem; text-align: left;
    vertical-align: top; overflow-wrap: anywhere; }
  th { background: #f0ead6; font-weight: 700; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  tfoot td { font-weight: 700; background: #f7f3e3; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { page-break-inside: avoid; }
  @page { margin: 12mm; }
  @media print { body { padding: 0; } }
</style></head><body>
<div class="company">${esc(meta.companyName)}</div>
<div class="title">${esc(meta.title)}</div>
<div class="meta">${esc(formatDateTime(at))} · ${rows.length} record${rows.length === 1 ? '' : 's'}</div>
${criteria}
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>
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

// Style indexes in styles.xml below.
const STYLE = { plain: 0, title: 1, meta: 2, header: 3, gold: 4, money: 5, count: 6, date: 7, percent: 8, totalGold: 9, totalMoney: 10, totalCount: 11, totalPercent: 12, totalLabel: 13 };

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

export function buildXlsx<T>(meta: ListExportMeta, columns: ListColumn<T>[], rows: T[]): Uint8Array {
  const at = meta.at ?? new Date();
  const totals = columnTotals(columns, rows);
  const showTotals = hasTotals(columns);
  const headerRow = 5;
  const firstDataRow = headerRow + 1;
  const lastDataRow = firstDataRow + rows.length - 1;

  const textCell = (ref: string, text: string, style: number) =>
    `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
  const numCell = (ref: string, n: number, style: number) =>
    `<c r="${ref}" s="${style}"><v>${n}</v></c>`;

  const sheetRows: string[] = [];
  sheetRows.push(`<row r="1">${textCell('A1', meta.companyName, STYLE.title)}</row>`);
  sheetRows.push(`<row r="2">${textCell('A2', meta.title, STYLE.title)}</row>`);
  sheetRows.push(`<row r="3">${textCell('A3',
    `${formatDateTime(at)} · ${rows.length} record${rows.length === 1 ? '' : 's'}`, STYLE.meta)}</row>`);
  sheetRows.push(`<row r="4">${textCell('A4',
    meta.criteria?.trim() ? `Criteria: ${meta.criteria.trim()}` : 'All records', STYLE.meta)}</row>`);
  sheetRows.push(`<row r="${headerRow}">${columns.map((c, i) =>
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
    const rowNum = lastDataRow + 1;
    const cells = columns.map((col, i) => {
      const ref = `${colLetter(i)}${rowNum}`;
      if (i === 0 && totals[0] === null) return textCell(ref, 'Total', STYLE.totalLabel);
      const t = totals[i];
      return t === null ? '' : numCell(ref, t, styleFor(col.kind, true));
    }).join('');
    sheetRows.push(`<row r="${rowNum}">${cells}</row>`);
  }

  const widths = columns.map((c, i) => {
    const w = c.width ?? Math.min(42, Math.max(12, c.header.length + 4));
    return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
  }).join('');
  const lastCol = colLetter(Math.max(0, columns.length - 1));
  const filter = rows.length > 0
    ? `<autoFilter ref="A${headerRow}:${lastCol}${lastDataRow}"/>` : '';

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${firstDataRow}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths}</cols>
<sheetData>${sheetRows.join('')}</sheetData>
${filter}
</worksheet>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3">
<numFmt numFmtId="164" formatCode="#,##0.000"/>
<numFmt numFmtId="165" formatCode="yyyy-mm-dd"/>
<numFmt numFmtId="166" formatCode="0.000&quot;%&quot;"/>
</numFmts>
<fonts count="3">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="13"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF0EAD6"/><bgColor rgb="FFF0EAD6"/></patternFill></fill>
</fills>
<borders count="2">
<border/>
<border><top style="thin"><color rgb="FF999999"/></top></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="14">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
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
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const sheetName = esc((meta.title || 'Records').slice(0, 31));
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>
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
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const enc = new TextEncoder();
  return zipStored([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rootRels) },
    { name: 'xl/workbook.xml', data: enc.encode(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet) },
    { name: 'xl/styles.xml', data: enc.encode(styles) },
  ]);
}

export function exportFileName(title: string, at = new Date()): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'records';
  return `${slug}-${formatDate(at)}.xlsx`;
}
