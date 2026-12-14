'use client';

// Print preview (owner, 14 Dec 2026). Standalone route outside the
// shell: no sidebar/header, so what prints is the document only.
//
// Data source: the existing printing API —
//   GET /print/voucher/:docType/:id  -> full HTML document
// The server resolves the template branch copy first, then the
// company-wide template, then the platform default, renders the
// figures into it and wraps it with @page { size: A5|A4|80mm }.
// (Assumption stated for the parent lane: this adapts the planned
// GET /printing/document/:family/:id {record, template} contract to
// the printing API that already exists; no figures are computed or
// re-derived in the browser.)
//
// The rendered document is shown in an iframe sized to the exact
// paper (A5 148x210mm, A4 210x297mm, thermal 80mm wide) and the
// Print button prints the iframe, so the template's own @page size
// governs the printer output. The toolbar never prints.
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { apiRaw } from '@/lib/api';

const PAPER_MM: Record<string, { w: number; h: number | null; label: string }> = {
  A5: { w: 148, h: 210, label: 'A5' },
  A4: { w: 210, h: 297, label: 'A4' },
  thermal80: { w: 80, h: null, label: '80 mm' },
};

function paperFromHtml(html: string): { w: number; h: number | null; label: string } {
  const m = html.match(/@page\s*\{[^}]*size:\s*([^;}]+)/i);
  const size = (m?.[1] ?? '').trim();
  if (/^A5$/i.test(size)) return PAPER_MM.A5;
  if (/^80mm/i.test(size)) return PAPER_MM.thermal80;
  return PAPER_MM.A4;
}

export default function PrintPreviewPage() {
  const params = useParams<{ docType: string; id: string }>();
  const docType = String(params?.docType ?? '');
  const id = String(params?.id ?? '');
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState('');
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRaw(`/print/voucher/${encodeURIComponent(docType)}/${encodeURIComponent(id)}`);
        const text = await res.text();
        if (!cancelled) setHtml(text);
      } catch (err: any) {
        if (!cancelled) setError(err?.message ?? 'Print document could not be loaded.');
      }
    })();
    return () => { cancelled = true; };
  }, [docType, id]);

  const paper = html ? paperFromHtml(html) : PAPER_MM.A4;

  function printNow() {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  }

  return (
    <main style={{ minHeight: '100vh', background: 'var(--gv-surface-2, #f4f4f5)', padding: '1rem', boxSizing: 'border-box' }}>
      <style>{`@media print { .gv-print-toolbar { display: none !important; } main { padding: 0 !important; background: #fff !important; } }`}</style>
      <div
        className="gv-print-toolbar"
        style={{
          display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap',
          maxWidth: `${paper.w}mm`, margin: '0 auto 0.8rem',
        }}
      >
        <strong style={{ fontSize: '1rem' }}>Print preview</strong>
        <span style={{ color: 'var(--gv-muted, #666)', fontSize: '0.9rem' }}>{paper.label}</span>
        <span style={{ flex: 1 }} />
        <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={!html} onClick={printNow}>
          Print
        </button>
        <button type="button" className="gv-btn-secondary" style={{ width: 'auto' }} onClick={() => window.close()}>
          Close
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            maxWidth: `${paper.w}mm`, margin: '0 auto', padding: '1rem',
            background: 'var(--gv-surface, #fff)', border: '1px solid var(--gv-line, #ddd)',
            borderRadius: 'var(--gv-radius, 0.5rem)',
          }}
        >
          {error}
        </div>
      )}

      {!html && !error && (
        <div style={{ maxWidth: `${paper.w}mm`, margin: '0 auto', color: 'var(--gv-muted, #666)' }}>Loading…</div>
      )}

      {html && (
        <iframe
          ref={frameRef}
          title="Print document"
          srcDoc={html}
          style={{
            display: 'block',
            width: `${paper.w}mm`,
            maxWidth: '100%',
            height: paper.h ? `${paper.h}mm` : '80vh',
            margin: '0 auto',
            border: '1px solid var(--gv-line, #ddd)',
            background: '#fff',
            boxSizing: 'border-box',
          }}
        />
      )}
    </main>
  );
}
