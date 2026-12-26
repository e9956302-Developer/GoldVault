'use client';

// Page-local shortcut wiring for the SaaS Admin / Company Admin panels
// (owner shortcut scheme, 15 Dec 2026; plan
// goldvault-shortcut-keys-plan.md). The shell lane owns the global
// helper; until it lands, these pages bind the same keys with the same
// meanings locally:
//   F2 — Existing tab: switch to Create tab + first field.
//        Create/Edit form: save (same button/handler as Save).
//        Confirmation pop-up open: confirm it (pop-up acts first).
//   F8 — focus Search (switching to Existing first if needed), text
//        selected; on a form with no search, first lookup field.
//   Enter — next field in entry order; last field moves to Save.
//        Textarea keeps newline (Ctrl+Enter moves on).
//   Esc — pop-ups close themselves first (shared dialog shell); else
//        clear search, else the page's clear/cancel, else blur.
// Capture phase + stopPropagation so the shell's data-hotkey dispatch
// and any form-level Enter chain never double-handle a key.
import { useEffect, useRef } from 'react';
import { findDialogPrimaryButton } from '@/components/save-confirm';

export type ShortcutGuideVariant = 'record' | 'list' | 'form' | 'view';

const GUIDE: Record<ShortcutGuideVariant, [string, string][]> = {
  record: [['F2', 'New/Save'], ['F8', 'Search'], ['Enter', 'Next field'], ['Esc', 'Close/Clear']],
  list: [['F8', 'Search'], ['Enter', 'Next field'], ['Esc', 'Close/Clear']],
  form: [['F2', 'Save'], ['F8', 'Search'], ['Enter', 'Next field'], ['Esc', 'Close/Clear']],
  view: [['Enter', 'Next field'], ['Esc', 'Close/Clear']],
};

/** The one guide line per page (owner-ordered exception to clean
 *  forms, guide line only): keys + actions, applicable keys only. */
export function ShortcutGuide({ variant = 'record', hideGuide = false, ...shortcuts }: { variant?: ShortcutGuideVariant; hideGuide?: boolean } & RecordPageShortcuts) {
  useRecordPageShortcuts({ ...shortcuts, variant });
  // Owner, 16 Dec 2026: Dashboard page shows no guide line (keys
  // still work); every other page keeps its line.
  if (hideGuide) return null;
  return (
    <p className="gv-gc-strip" data-shortcut-guide>
      {GUIDE[variant].map(([kbd, label], i) => (
        <span key={kbd}>
          {i > 0 && ' · '}
          <kbd>{kbd}</kbd> {label}
        </span>
      ))}
    </p>
  );
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const visible = (el: HTMLElement) => el.offsetParent !== null || el.getClientRects().length > 0;

function fieldsIn(scope: ParentNode): Field[] {
  return Array.from(
    scope.querySelectorAll<Field>(
      'input:not([type="hidden"]):not([type="file"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])',
    ),
  ).filter((el) => visible(el) && !(el instanceof HTMLInputElement && el.type === 'search'));
}

function focusSelect(el: Field | HTMLElement | null | undefined) {
  if (!el) return false;
  el.focus();
  if (el instanceof HTMLInputElement) el.select?.();
  return document.activeElement === el;
}

function searchInput(): HTMLInputElement | null {
  const el = document.querySelector<HTMLInputElement>(
    'main input[type="search"], main input[data-hotkey="search"], main input[placeholder^="Search"]',
  );
  return el && visible(el) ? el : null;
}

function firstFormField(): Field | null {
  const main = document.querySelector('main') ?? document;
  return fieldsIn(main).find(
    (el) => !(el instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(el.type)),
  ) ?? null;
}

function saveButton(): HTMLButtonElement | null {
  const main = document.querySelector('main') ?? document;
  const submit = main.querySelector<HTMLButtonElement>('form button[type="submit"]:not([disabled])');
  if (submit && visible(submit)) return submit;
  return Array.from(main.querySelectorAll<HTMLButtonElement>('button.gv-btn:not([disabled])'))
    .find((b) => visible(b) && /^(save|create|record|submit|post|update|apply|add (role|staff|plan|branch|company|account|employee))\b/i.test((b.textContent ?? '').trim())) ?? null;
}

function clearSearch(el: HTMLInputElement) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
}

export interface RecordPageShortcuts {
  /** Guide variant: list/view pages print no F2 (view also no F8),
   *  so those keys must not act there either — no dead/unprinted keys. */
  variant?: ShortcutGuideVariant;
  tab?: 'create' | 'existing';
  setTab?: (tab: 'create' | 'existing') => void;
  /** F2 on the form. Default: click the visible Save/submit button. */
  onSave?: () => void;
  saveEnabled?: boolean;
  /** Esc with no pop-up and no search text: clear/cancel the form. */
  onEscClear?: () => void;
}

export function useRecordPageShortcuts(opts: RecordPageShortcuts) {
  const ref = useRef(opts);
  ref.current = opts;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const o = ref.current;
      const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
      const dialog = dialogs.length ? dialogs[dialogs.length - 1] : null;

      if (e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !(e.target instanceof HTMLTextAreaElement))) {
        e.preventDefault();
        e.stopPropagation();
        if (dialog) {
          // F2 / Ctrl+Enter confirms the pop-up (marked primary, else
          // confirm/save label). A view-only Details pop-up resolves
          // no primary, so F2 there does nothing harmful.
          findDialogPrimaryButton(dialog)?.click();
          return;
        }
        if (o.variant === 'list' || o.variant === 'view') return;
        if (o.tab === 'existing' && o.setTab) {
          o.setTab('create');
          window.setTimeout(() => focusSelect(firstFormField()), 60);
          return;
        }
        if (o.saveEnabled === false) return;
        if (o.onSave) o.onSave();
        else saveButton()?.click();
        return;
      }

      if (e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        if (dialog || o.variant === 'view') return;
        const search = searchInput();
        if (search) { focusSelect(search); return; }
        if (o.tab === 'create' && o.setTab) {
          o.setTab('existing');
          window.setTimeout(() => focusSelect(searchInput()), 60);
          return;
        }
        focusSelect(firstFormField());
        return;
      }

      if (e.key === 'F4' || e.key === 'F9' || e.key === 'F10') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (e.key === 'Escape') {
        if (dialog) return; // shared dialog shell closes it first
        // Open navigation drawer owns Esc (shell closes it) — never
        // swallow it for page clear (Owner Dashboard, 26 Dec 2026).
        if (document.querySelector('.gv-sidebar.is-open')) return;
        // Header menus (profile / notifications) own Escape while
        // focus is inside them — never swallow it for page clear.
        if ((e.target as HTMLElement)?.closest?.('.gv-profile-wrap, .gv-notif-wrap')) return;
        // An open search dropdown (SearchSelect / CompanyPicker) owns
        // Esc: it closes and restores the selected value. This capture
        // handler must not blur/clear first (owner, 20 Dec 2026).
        const escTarget = e.target as HTMLElement;
        if (escTarget?.getAttribute?.('role') === 'combobox' && escTarget.getAttribute('aria-expanded') === 'true') return;
        if (document.querySelector('[role="combobox"][aria-expanded="true"]')) return;
        const search = searchInput();
        if (search && search.value) {
          e.preventDefault();
          e.stopPropagation();
          clearSearch(search);
          return;
        }
        if (o.onEscClear) {
          e.preventDefault();
          e.stopPropagation();
          o.onEscClear();
          return;
        }
        (document.activeElement as HTMLElement | null)?.blur?.();
        return;
      }

      if (e.key === 'Enter') {
        const target = e.target as HTMLElement;
        // An open search dropdown owns Enter: it selects the
        // highlighted match (arrows browse). Enter again, list closed
        // and value valid, falls through to next-field below. Typed
        // unselected text (aria-invalid) also stays with the dropdown
        // so it can reopen instead of moving on (owner, 20 Dec 2026:
        // Admin Create Company plan could not be picked by keyboard).
        if (target?.getAttribute?.('role') === 'combobox' &&
            (target.getAttribute('aria-expanded') === 'true' || target.getAttribute('aria-invalid') === 'true')) return;
        if (target instanceof HTMLTextAreaElement && !(e.ctrlKey || e.metaKey)) return;
        if (dialog) {
          // Enter inside a pop-up: next field within the pop-up, last
          // field confirms it — never a field/button behind it.
          if (target.tagName === 'BUTTON' || target.tagName === 'A') return;
          if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) return;
          if (target instanceof HTMLInputElement && ['file', 'button', 'submit'].includes(target.type)) return;
          e.preventDefault();
          e.stopPropagation();
          const dialogFields = fieldsIn(dialog);
          const at = dialogFields.indexOf(target as Field);
          const nextField = at >= 0 ? dialogFields[at + 1] : undefined;
          if (nextField) focusSelect(nextField);
          else findDialogPrimaryButton(dialog)?.click();
          return;
        }
        if (target instanceof HTMLInputElement && target.type === 'search') {
          e.preventDefault();
          e.stopPropagation();
          target.blur(); // results are already filtered live
          return;
        }
        if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) return;
        if (target instanceof HTMLInputElement && ['file', 'button', 'submit'].includes(target.type)) return;
        const scope = target.closest('form, [data-enter-chain], .gv-card') ?? document.querySelector('main') ?? document;
        const fields = fieldsIn(scope).filter(
          (el) => !(el instanceof HTMLInputElement && el.type === 'file'),
        );
        const idx = fields.indexOf(target as Field);
        if (idx < 0) return;
        e.preventDefault();
        e.stopPropagation();
        const next = fields[idx + 1];
        if (next) focusSelect(next);
        else saveButton()?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
