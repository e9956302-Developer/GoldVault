'use client';

import { useShortcutKeys } from './shortcut-keys';
import { findScopePrimaryButton } from './save-confirm';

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
 * Delegates to the shell shortcut registry (shortcut-keys.tsx, owner
 * 15 Dec 2026): one global handler, modal pop-up priority, legacy
 * data-hotkey fallback. New/migrated pages should prefer
 * useRecordTabShortcuts, which adds F2 Existing->Create+first field
 * and the shell guide line.
 */
export interface PageShortcuts {
  /** F2 / Ctrl+Enter. Omit on views with no save (lists). */
  onSave?: () => void;
  /** Extra gate for F2 (e.g. not while a save is in flight). Default true. */
  saveEnabled?: boolean;
  onF4?: () => void;
  onF8?: () => void;
  onF9?: () => void;
  onF10?: () => void;
  onEsc?: () => void;
}

export function usePageShortcuts(opts: PageShortcuts) {
  useShortcutKeys({
    onSave: opts.onSave,
    saveEnabled: opts.saveEnabled,
    onSearch: opts.onF8,
    onF4: opts.onF4,
    onF9: opts.onF9,
    onF10: opts.onF10,
    onClear: opts.onEsc,
    // Legacy pages print their own ShortcutStrip; the shell guide line
    // takes over when a page migrates to useRecordTabShortcuts.
    guideKeys: null,
  });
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
 * next field in DOM order (never submits); Enter on the LAST field moves
 * control to the form's Save/primary button (owner, 17 Dec 2026 —
 * Counters single-field form dead-ended here), and Enter again on that
 * button saves through the confirmation pop-up. Attach to the form
 * container's onKeyDown. Textareas keep their newline (Ctrl+Enter moves).
 */
export function formEnterChain(e: React.KeyboardEvent) {
  if (e.key !== 'Enter') return;
  const target = e.target as HTMLElement;
  if (target.tagName === 'BUTTON') return;
  // An open search dropdown owns Enter (select); unselected typed
  // text reopens it instead of moving on.
  if (target.getAttribute?.('role') === 'combobox' &&
      (target.getAttribute('aria-expanded') === 'true' || target.getAttribute('aria-invalid') === 'true')) return;
  // Textarea keeps Enter for newline; Ctrl+Enter moves to next field.
  // Ctrl+Enter elsewhere is Save (shell host), never next-field.
  if (target.tagName === 'TEXTAREA' ? !(e.ctrlKey || e.metaKey) : (e.ctrlKey || e.metaKey)) return;
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) return;
  if (target instanceof HTMLInputElement && ['file', 'submit', 'button'].includes(target.type)) return;
  // Inside a pop-up the chain stays inside it (last field focuses its
  // primary button); otherwise the form / enter-chain container.
  const form = target.closest('[role="dialog"], form, [data-enter-chain]') as HTMLElement | null;
  if (!form) return;
  const fields = Array.from(
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]):not([type="file"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])',
    ),
  ).filter((el) => el.offsetParent !== null || el === target);
  const idx = fields.indexOf(target as any);
  if (idx < 0) return;
  e.preventDefault();
  const next = fields[idx + 1];
  if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select?.(); }
  else findScopePrimaryButton(form)?.focus();
}
