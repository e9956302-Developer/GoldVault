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

/**
 * Wraps a rendered body in a full HTML document with the paper size
 * applied. When a frame is supplied (every real receipt/voucher render),
 * the standard GoldVault header/footer surrounds the template body —
 * custom templates keep their body; the frame is not theirs to remove.
 * Thermal paper gets tighter margins so the compact frame fits 80mm.
 */
export function wrapDocument(body: string, css: string, paperSize: string, frame?: DocumentFrame): string {
  const size = paperSize === 'thermal80' ? '80mm auto' : paperSize === 'A5' ? 'A5' : 'A4';
  const margin = paperSize === 'thermal80' ? '4mm' : '10mm';
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
@page { size: ${size}; margin: ${margin}; }
body { font-family: sans-serif; font-size: 12px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; }
${css}
${frame?.css ?? ''}
</style></head><body>${frame?.headerHtml ?? ''}${body}${frame?.footerHtml ?? ''}</body></html>`;
}
