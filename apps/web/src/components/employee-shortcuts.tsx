'use client';

// Employee-pages shortcut wiring (owner scheme, 15 Dec 2026):
//   F2 — on Existing/History tab: go to Create tab + first field.
//        (On the Create form, F2 Save stays with usePageShortcuts.)
//   F8 — on Existing tab: focus the universal search, text selected.
//   Esc — on Existing tab: clear the search (pop-ups close themselves
//        first; while a dialog is open this handler stands aside).
//   Enter — next field, for pages with no Enter chain of their own.
// Guide line: EmployeeGuide prints the applicable keys per view, using
// the shared ShortcutStrip markup so every page reads identically.
import { useEffect, useRef } from 'react';
import { ShortcutStrip, type StripKey } from './shortcut-strip';
import { findSaveButton, findScopePrimaryButton } from './save-confirm';

function dialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"]');
}

function visible(el: HTMLElement): boolean {
  return el.offsetParent !== null || el.getClientRects().length > 0;
}

/** Focus the create form's first field after the tab switch renders. */
export function focusFirstField() {
  window.setTimeout(() => {
    const auto = Array.from(document.querySelectorAll<HTMLElement>('[data-autofocus]')).find(visible);
    const first = auto ?? Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'main input:not([type="hidden"]):not([type="search"]):not([type="checkbox"]):not([type="radio"]):not([disabled]), main select:not([disabled]), main textarea:not([disabled])',
      ),
    ).find(visible);
    first?.focus();
    if (first instanceof HTMLInputElement) first.select?.();
  }, 60);
}

export function focusSearchField(): boolean {
  const els = Array.from(document.querySelectorAll<HTMLInputElement>('[data-hotkey="search"]')).filter(visible);
  const el = els[els.length - 1];
  if (!el) return false;
  el.focus();
  el.select?.();
  return true;
}

function clearSearchField(): boolean {
  const els = Array.from(document.querySelectorAll<HTMLInputElement>('[data-hotkey="search"]')).filter(visible);
  const el = els.find((e) => e.value) ?? els[els.length - 1];
  if (!el || !el.value) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  return true;
}

/**
 * Existing-tab keys. Capture phase + stopPropagation so the page's
 * Create-tab usePageShortcuts handler never double-fires on F2/F8.
 * `active` must be true only while the Existing/History view is shown.
 */
export function useExistingShortcuts(opts: { active: boolean; onNew?: () => void }) {
  const ref = useRef(opts);
  ref.current = opts;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const o = ref.current;
      if (!o.active || dialogOpen()) return;
      if (e.key === 'F2' && o.onNew) {
        e.preventDefault();
        e.stopPropagation();
        o.onNew();
        focusFirstField();
      } else if (e.key === 'F8') {
        if (focusSearchField()) {
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.key === 'Escape') {
        if (document.querySelector('.gv-sidebar.is-open')) return; // drawer owns Esc
        if ((e.target as HTMLElement)?.closest?.('.gv-profile-wrap, .gv-notif-wrap')) return;
        // An open search dropdown owns Esc (close + restore value).
        if (document.querySelector('[role="combobox"][aria-expanded="true"]')) return;
        if (clearSearchField()) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

/**
 * Enter = next field for pages without their own Enter chain.
 * Textareas keep newline; buttons keep native Enter; Enter on the last
 * field moves control to the form's Save/primary button (submit or
 * type=button alike — owner, 17 Dec 2026).
 */
export function useEnterNextField(active = true) {
  const ref = useRef(active);
  ref.current = active;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!ref.current || e.key !== 'Enter' || dialogOpen()) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'BUTTON') return;
      // Textarea keeps Enter for newline; Ctrl+Enter moves on. Other
      // fields ignore Ctrl+Enter (that is F2 Save in the shell host).
      if (target.tagName === 'TEXTAREA' ? !(e.ctrlKey || e.metaKey) : (e.ctrlKey || e.metaKey)) return;
      if (target.getAttribute?.('role') === 'combobox' &&
          (target.getAttribute('aria-expanded') === 'true' || target.getAttribute('aria-invalid') === 'true')) return;
      if (target instanceof HTMLInputElement && target.type === 'search') {
        e.preventDefault();
        target.blur(); // results are already filtered live
        return;
      }
      if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) return;
      const scope = target.closest('form, [data-enter-chain], main') as HTMLElement | null;
      if (!scope) return;
      const fields = Array.from(
        scope.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'input:not([type="hidden"]):not([type="search"]):not([type="file"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])',
        ),
      ).filter(visible);
      const idx = fields.indexOf(target as any);
      if (idx < 0) return;
      e.preventDefault();
      const next = fields[idx + 1];
      if (next) {
        next.focus();
        if (next instanceof HTMLInputElement) next.select?.();
      } else if (scope.tagName === 'MAIN') {
        findSaveButton()?.focus();
      } else {
        findScopePrimaryButton(scope)?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Guide line per view — applicable keys only. */
export function EmployeeGuide({ mode, saveLabel, f8Label }: {
  mode: 'existing' | 'create' | 'view';
  saveLabel?: string;
  f8Label?: string;
}) {
  const keys: StripKey[] =
    mode === 'existing'
      ? [
          { kbd: 'F2', label: 'New' },
          { kbd: 'F8', label: 'Search' },
          { kbd: 'Esc', label: 'Clear search' },
        ]
      : mode === 'create'
        ? [
            { kbd: 'F2', label: saveLabel ?? 'Save' },
            { kbd: 'F8', label: f8Label ?? 'First field' },
            { kbd: 'Enter', label: 'Next field' },
            { kbd: 'Esc', label: 'Close / Clear' },
          ]
        : [
            { kbd: 'F8', label: 'Search' },
            { kbd: 'Esc', label: 'Clear search' },
          ];
  return <ShortcutStrip keys={keys} />;
}
