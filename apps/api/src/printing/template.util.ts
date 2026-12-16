/**
 * A tiny, safe placeholder renderer for print templates (spec section 10).
 * Supported syntax — nothing else is evaluated:
 *   {{field}}                 value from the data (HTML-escaped)
 *   {{#each lines}}...{{/each}}   repeat per item; inside, {{field}} reads the item
 *   {{#if field}}...{{/if}}   include when the value is truthy / non-zero
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function lookup(data: any, path: string): any {
  if (!data) return undefined;
  if (path === 'this') return data;
  return path.split('.').reduce((acc: any, key: string) => (acc == null ? undefined : acc[key]), data);
}

function isTruthy(value: any): boolean {
  if (value === undefined || value === null || value === false || value === '') return false;
  if (typeof value === 'string' && Number(value) === 0) return false;
  if (typeof value === 'number' && value === 0) return false;
  return true;
}

export function renderTemplate(template: string, data: any): string {
  let out = template;
  // each blocks (non-nested by design)
  out = out.replace(/\{\{#each\s+([\w.]+)\}\}([\s\S]*?)\{\{\/each\}\}/g, (_m, path, inner) => {
    const items = lookup(data, path);
    if (!Array.isArray(items)) return '';
    return items.map((item) => renderScalars(inner, item, data)).join('');
  });
  // if blocks
  out = out.replace(/\{\{#if\s+([\w.]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_m, path, inner) => {
    return isTruthy(lookup(data, path)) ? renderScalars(inner, data, data) : '';
  });
  return renderScalars(out, data, data);
}

function renderScalars(text: string, scope: any, root: any): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path) => {
    let value = lookup(scope, path);
    if (value === undefined && scope !== root) value = lookup(root, path);
    if (value === undefined || value === null) return '';
    return escapeHtml(String(value));
  });
}

/** Professional frame injected around every template body (print-frame.ts). */
export interface DocumentFrame {
  headerHtml: string;
  footerHtml: string;
  css: string;
}

/** Papers a print render may be asked for (print popup: Thermal | A5,
 *  A4 retained where already offered). */
export type PrintPaper = 'thermal80' | 'A5' | 'A4';
export const PRINT_PAPERS: readonly PrintPaper[] = ['thermal80', 'A5', 'A4'];
export function isPrintPaper(value: unknown): value is PrintPaper {
  return value === 'thermal80' || value === 'A5' || value === 'A4';
}

/** Unknown/legacy template paper values read as A4 (as wrapDocument always has). */
function normalisePaper(paperSize: string): PrintPaper {
  return paperSize === 'thermal80' || paperSize === 'A5' ? paperSize : 'A4';
}

const PAPER_WIDTH_RANK: Record<PrintPaper, number> = { thermal80: 0, A5: 1, A4: 2 };

/**
 * Adaptation CSS for rendering a template body on a paper other than the
 * one it was designed for (print popup paper override). Scoped to the
 * .gv-paper-adapt wrapper wrapDocument puts around the body, so the
 * professional frame (already scaled for the chosen paper) is untouched.
 * Empty when the chosen paper is the template's own paper.
 */
export function paperAdaptationCss(templatePaperSize: string, chosenPaperSize: string): string {
  const from = normalisePaper(templatePaperSize);
  const to = normalisePaper(chosenPaperSize);
  if (from === to) return '';
  const marker = `/* gv-paper-adaptation: ${from} -> ${to} */`;
  if (PAPER_WIDTH_RANK[to] < PAPER_WIDTH_RANK[from]) {
    // Wider-designed body on narrower paper (A5/A4 -> thermal80, A4 -> A5):
    // shrink type, tighten cells and force everything to wrap inside the
    // printable width instead of overflowing / clipping at the edge.
    const thermal = to === 'thermal80';
    return `${marker}
.gv-paper-adapt { max-width: 100%; font-size: ${thermal ? '10px' : '11px'}; line-height: 1.35; overflow-wrap: anywhere; word-break: break-word; }
.gv-paper-adapt * { box-sizing: border-box; max-width: 100% !important; min-width: 0; flex-wrap: wrap; overflow-wrap: anywhere; }
.gv-paper-adapt table { width: 100%; }
.gv-paper-adapt th, .gv-paper-adapt td { padding: ${thermal ? '2px 3px' : '2px 4px'}; font-size: ${thermal ? '10px' : '11px'}; overflow-wrap: anywhere; }
.gv-paper-adapt img { max-width: 100% !important; height: auto; }
.gv-paper-adapt h1 { font-size: ${thermal ? '15px' : '17px'}; }
.gv-paper-adapt h2 { font-size: ${thermal ? '13px' : '15px'}; }
.gv-paper-adapt h3 { font-size: ${thermal ? '11.5px' : '13px'}; }`;
  }
  // Narrower-designed body on wider paper (thermal80 -> A5/A4, A5 -> A4):
  // keep it readable at the larger size — slightly larger type and cell
  // padding, full printable width available, nothing clipped.
  return `${marker}
.gv-paper-adapt { max-width: 100%; font-size: 12.5px; line-height: 1.45; overflow-wrap: anywhere; word-break: break-word; }
.gv-paper-adapt * { box-sizing: border-box; max-width: 100% !important; min-width: 0; flex-wrap: wrap; overflow-wrap: anywhere; }
.gv-paper-adapt table { width: 100%; }
.gv-paper-adapt th, .gv-paper-adapt td { padding: 4px 6px; font-size: 12px; overflow-wrap: anywhere; }
.gv-paper-adapt img { max-width: 100% !important; height: auto; }`;
}

/**
 * Wraps a rendered body in a full HTML document with the paper size
 * applied. When a frame is supplied (every real receipt/voucher render),
 * the standard GoldVault header/footer surrounds the template body —
 * custom templates keep their body; the frame is not theirs to remove.
 * Thermal paper gets tighter margins so the compact frame fits 80mm.
 *
 * paperSize is the CHOSEN paper (template's own, or the print popup's
 * override) and governs @page + the frame. When templatePaperSize is
 * given and differs, the body is wrapped in .gv-paper-adapt and the
 * adaptation CSS (after the template CSS, before the frame CSS) fits the
 * designed body to the chosen paper.
 */
export function wrapDocument(body: string, css: string, paperSize: string, frame?: DocumentFrame, templatePaperSize?: string): string {
  const size = paperSize === 'thermal80' ? '80mm auto' : paperSize === 'A5' ? 'A5' : 'A4';
  const margin = paperSize === 'thermal80' ? '4mm' : '10mm';
  const adaptation = templatePaperSize ? paperAdaptationCss(templatePaperSize, paperSize) : '';
  const wrappedBody = adaptation
    ? `<div class="gv-paper-adapt gv-adapt-to-${normalisePaper(paperSize)}">${body}</div>`
    : body;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
@page { size: ${size}; margin: ${margin}; }
body { font-family: sans-serif; font-size: 12px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; }
${css}
${adaptation}
${frame?.css ?? ''}
</style></head><body>${frame?.headerHtml ?? ''}${wrappedBody}${frame?.footerHtml ?? ''}</body></html>`;
}
