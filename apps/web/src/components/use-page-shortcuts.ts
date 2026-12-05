'use client';

import { useEffect, useRef } from 'react';

/**
 * The one shared page-shortcut hook (REQ-139). Extracted from the Gold Cast
 * page's keyboard handling so every transaction and master page binds the
 * same keys with the same meanings:
 *   F2 / Ctrl+Enter — the page's primary save (same handler as the button)
 *   F8 — the page's first working field (entry field, or Search on lists)
 *   F9 / F10 — Discount / payment area, only on pages that register them
 *   Esc — the page's safe cancel (clear entry row / close form / clear search)
 * Enter chaining stays with each page's fields (or the shared form chain
 * helper below for master forms).
 *
 * The latest registered handlers are kept in a ref, so a key press always
 * calls the CURRENT handler with the CURRENT page state, while the window
 * listener itself is bound once.
 */
export interface PageShortcuts {
  /** F2 / Ctrl+Enter. Omit on views with no save (lists). */
  onSave?: () => void;
  /** Extra gate for F2 (e.g. not while a save is in flight). Default true. */
  saveEnabled?: boolean;
  onF8?: () => void;
  onF9?: () => void;
  onF10?: () => void;
  onEsc?: () => void;
}

export function usePageShortcuts(opts: PageShortcuts) {
  const ref = useRef(opts);
  ref.current = opts;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const o = ref.current;
      if (e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        e.preventDefault();
        if (o.onSave && o.saveEnabled !== false) o.onSave();
      } else if (e.key === 'F8') {
        e.preventDefault();
        o.onF8?.();
      } else if (e.key === 'F9') {
        if (o.onF9) { e.preventDefault(); o.onF9(); }
      } else if (e.key === 'F10') {
        if (o.onF10) { e.preventDefault(); o.onF10(); }
      } else if (e.key === 'Escape') {
        o.onEsc?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Focus helper: focus + select a field by ref. */
export function focusField(ref: { current: { focus: () => void; select?: () => void } | null } | undefined) {
  const el = ref?.current;
  if (!el) return;
  el.focus();
  el.select?.();
}

/**
 * Enter chain for master create/edit forms: Enter in a field moves to the
 * next field in DOM order (never submits). Attach to the form container's
 * onKeyDown. Textareas keep their newline (Enter is not intercepted there).
 */
export function formEnterChain(e: React.KeyboardEvent) {
  if (e.key !== 'Enter') return;
  const target = e.target as HTMLElement;
  if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return;
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement)) return;
  const form = target.closest('form, [data-enter-chain]') as HTMLElement | null;
  if (!form) return;
  const fields = Array.from(
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
    ),
  ).filter((el) => el.offsetParent !== null || el === target);
  const idx = fields.indexOf(target as any);
  if (idx < 0) return;
  e.preventDefault();
  const next = fields[idx + 1];
  if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select?.(); }
}
