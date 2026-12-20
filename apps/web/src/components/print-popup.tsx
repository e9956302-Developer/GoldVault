'use client';

// Print pop-up (owner, 16 Dec 2026): every Print action opens ONE
// centred pop-up with paper tabs — Thermal selected by default, A5
// beside it (A4 only as a third tab where it was already offered,
// e.g. an A4 template / wide list). Switching tab re-renders the same
// document in that paper layout inside the same pop-up; Print prints
// the selected tab only. Thermal is the default every time — the
// last choice is deliberately not remembered.
//
// Keyboard: Esc closes (shared dialog shell, focus returns to the
// Print button), Enter prints (Print button holds initial focus),
// Left/Right arrows switch tabs, Tab moves through tabs/buttons.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionButton, useDialogShell } from './record-actions';
import { WaitState } from './vault-wheel';

export type PrintPaper = 'thermal80' | 'A5' | 'A4';

export const PRINT_PAPER_LABEL: Record<PrintPaper, string> = {
  thermal80: 'Thermal',
  A5: 'A5',
  A4: 'A4',
};

// Preview widths in mm (exact paper width; height scrolls in the
// pop-up so long thermal receipts / multi-page lists stay usable).
const PAPER_WIDTH_MM: Record<PrintPaper, number> = {
  thermal80: 80,
  A5: 148,
  A4: 210,
};

export function PrintPopup({ title, papers = ['thermal80', 'A5'], loadHtml, onClose }: {
  title: string;
  /** Tabs in order; Thermal first and selected by default. */
  papers?: PrintPaper[];
  /** Rendered standalone HTML document for the chosen paper. */
  loadHtml: (paper: PrintPaper) => Promise<string>;
  onClose: () => void;
}) {
  const tabs = papers.length ? papers : (['thermal80', 'A5'] as PrintPaper[]);
  const [paper, setPaper] = useState<PrintPaper>(tabs[0]);
  const [htmlByPaper, setHtmlByPaper] = useState<Partial<Record<PrintPaper, string>>>({});
  const [errorByPaper, setErrorByPaper] = useState<Partial<Record<PrintPaper, string>>>({});
  const [loading, setLoading] = useState<PrintPaper | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const tabRefs = useRef<Partial<Record<PrintPaper, HTMLButtonElement | null>>>({});
  const loadRef = useRef(loadHtml);
  loadRef.current = loadHtml;

  const { boxRef, zIndex } = useDialogShell(onClose, (box) =>
    box.querySelector<HTMLElement>('.gv-dialog-actions button[data-action="print"]'));

  const load = useCallback(async (p: PrintPaper) => {
    setLoading(p);
    try {
      const html = await loadRef.current(p);
      setHtmlByPaper((prev) => ({ ...prev, [p]: html }));
      setErrorByPaper((prev) => ({ ...prev, [p]: undefined }));
    } catch (err: any) {
      setErrorByPaper((prev) => ({
        ...prev,
        [p]: err?.message ?? 'Print document could not be loaded.',
      }));
    } finally {
      setLoading((cur) => (cur === p ? null : cur));
    }
  }, []);

  useEffect(() => {
    if (htmlByPaper[paper] === undefined && errorByPaper[paper] === undefined && loading !== paper) {
      void load(paper);
    }
    // Load each paper once, on first selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper]);

  const html = htmlByPaper[paper];
  const error = errorByPaper[paper];
  const busy = loading === paper && html === undefined;

  function printNow() {
    const win = frameRef.current?.contentWindow;
    if (!win || !html) return;
    win.focus();
    win.print();
  }

  function onTabKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const idx = tabs.indexOf(paper);
    const next = tabs[(idx + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    setPaper(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-gv-print-popup
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Enter prints from anywhere except a button (buttons keep
          // their own Enter: tab select / Close / Print).
          if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault();
            printNow();
          }
        }}
        style={{
          background: 'var(--gv-surface)', color: 'var(--gv-ink)',
          border: '1px solid var(--gv-line)',
          borderRadius: 'calc(var(--gv-radius) * 2)',
          boxShadow: '0 1.5rem 3rem rgba(0, 0, 0, 0.35)',
          width: 'fit-content', maxWidth: '100%',
          maxHeight: 'calc(100dvh - 2rem)',
          display: 'flex', flexDirection: 'column',
          whiteSpace: 'normal',
        }}
      >
        <div style={{
          display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap',
          padding: '1rem 1.25rem 0', borderBottom: '1px solid var(--gv-line)',
        }}>
          <h3 style={{ margin: 0, fontSize: '1.1rem', overflowWrap: 'anywhere' }}>{title}</h3>
          <span style={{ flex: 1 }} />
          <div
            role="tablist"
            aria-label="Paper"
            data-gv-print-tabs
            onKeyDown={onTabKeyDown}
            style={{ display: 'flex', gap: '0.25rem' }}
          >
            {tabs.map((p) => (
              <button
                key={p}
                ref={(el) => { tabRefs.current[p] = el; }}
                type="button"
                role="tab"
                aria-selected={paper === p}
                data-gv-print-tab={p}
                className={`gv-record-tab${paper === p ? ' is-active' : ''}`}
                onClick={() => setPaper(p)}
              >
                {PRINT_PAPER_LABEL[p]}
              </button>
            ))}
          </div>
        </div>

        <div
          role="tabpanel"
          aria-label={`${PRINT_PAPER_LABEL[paper]} preview`}
          style={{
            overflow: 'auto', minHeight: 0,
            padding: '1rem 1.25rem',
            background: 'var(--gv-surface-2, #f4f4f5)',
            display: 'flex', justifyContent: 'center',
          }}
        >
          {busy && <WaitState size="lg" label="Preparing print…" />}
          {!busy && error && (
            <div role="alert" style={{ maxWidth: '26rem', padding: '1rem' }}>
              <p style={{ margin: '0 0 0.75rem' }}>{error}</p>
              <ActionButton action="print" onClick={() => void load(paper)}>Try again</ActionButton>
            </div>
          )}
          {html && (
            <iframe
              key={paper}
              ref={frameRef}
              title={`${title} — ${PRINT_PAPER_LABEL[paper]}`}
              data-gv-print-frame={paper}
              srcDoc={html}
              style={{
                display: 'block',
                width: `${PAPER_WIDTH_MM[paper]}mm`,
                maxWidth: '100%',
                height: 'min(62dvh, 44rem)',
                border: '1px solid var(--gv-line)',
                background: '#fff',
                boxSizing: 'border-box',
                flexShrink: 0,
              }}
            />
          )}
        </div>

        <div
          className="gv-dialog-actions"
          style={{ padding: '0.85rem 1.25rem 1rem', borderTop: '1px solid var(--gv-line)' }}
        >
          <ActionButton action="cancel" onClick={onClose}>Close</ActionButton>
          <span data-gv-print-now-wrap>
            <ActionButton action="print" dialogPrimary onClick={printNow} disabled={!html || busy}>
              Print {PRINT_PAPER_LABEL[paper]}
            </ActionButton>
          </span>
        </div>
      </div>
    </div>
  );
}
