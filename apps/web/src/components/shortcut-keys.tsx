'use client';

// Shortcut keys, whole application (owner, 15 Dec 2026; plan
// goldvault-shortcut-keys-plan.md): F2 New/Save, F8 Search, Enter Next
// field, Esc Close/Clear — same keys in SaaS Admin, Company Admin and
// Employee panels, with a small guide line on each page.
//
// Architecture: ONE global key handler, mounted once by the shell
// (<ShortcutKeysHost/> in (shell)/layout.tsx). Pages never add their
// own window key listeners; they REGISTER their handlers with
// useShortcutKeys() (or the record-page helper useRecordTabShortcuts)
// and the host dispatches to the most recently mounted enabled
// registration. Priority on every key press:
//   1. An open modal pop-up ([role="dialog"][aria-modal="true"]) —
//      Esc is the dialog shell's (capture phase, stops propagation);
//      F2 / Enter act on the pop-up's primary action only
//      ([data-gv-dialog-primary], or the legacy [data-hotkey="post"]
//      Confirm-post button); F8 is swallowed. Page handlers behind a
//      modal never fire.
//   2. The topmost page registration.
//   3. Legacy data-hotkey fallback (F2 post / F8 search / F9 discount /
//      F10 received) for pages not yet migrated to registration.
// The host also renders the guide line above the page, computed from
// the active registration — applicable keys only, never a key that
// does nothing in the current view.
import { useEffect, useRef, useState } from 'react';
import { findDialogPrimaryButton, findSaveButton, findScopePrimaryButton } from '@/components/save-confirm';

export interface GuideKey {
  kbd: string;
  label: string;
}

export interface ShortcutKeysOptions {
  /** Registration participates only while true (default true). Pages
   *  with several entities register once per entity and enable only
   *  the visible/active one. */
  enabled?: boolean;
  /** Current tab, drives the F2 guide label. Null/omitted = no tabs. */
  tab?: 'create' | 'existing' | null;
  /** F2 on the Existing/History tab: switch to Create + focus first
   *  field. useRecordTabShortcuts wires this for record pages. */
  onNew?: () => void;
  /** F2 on the Create/Edit form: save (same handler as Save/Post). */
  onSave?: () => void;
  /** Extra gate for F2 save (e.g. save in flight, no permission). */
  saveEnabled?: boolean;
  /** F8: focus page search (Existing) / first lookup field (Create).
   *  Select the text so typing replaces it. */
  onSearch?: () => void;
  /** Esc with no pop-up open: clear search / clear form / cancel edit.
   *  Confirm before discarding unsaved changes (page's job). */
  onClear?: () => void;
  /** Legacy page-specific keys, kept where they exist. */
  onF4?: () => void;
  onF9?: () => void;
  onF10?: () => void;
  /** Enter moves to the next field inside the page form. Default
   *  false — transaction pages keep their own Enter chains. */
  enterChain?: boolean;
  /** Enter on the last chain field: 'save' calls onSave, 'focus-save'
   *  focuses [data-gv-save], 'none' stays. Default 'focus-save'. */
  enterLastField?: 'save' | 'focus-save' | 'none';
  /** Page-specific guide keys appended after the standard four. */
  extraGuideKeys?: GuideKey[];
  /** Full guide override; null hides the guide line for this page. */
  guideKeys?: GuideKey[] | null;
}

interface Registration {
  id: symbol;
  opts: ShortcutKeysOptions;
}

const registrations: Registration[] = [];
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

function activeRegistration(): Registration | null {
  for (let i = registrations.length - 1; i >= 0; i--) {
    if (registrations[i].opts.enabled !== false) return registrations[i];
  }
  return null;
}

/** Register this page's shortcut handlers with the shell host. The
 *  latest options are always used (ref), so handlers see current
 *  page state; registration order = mount order, topmost wins. */
export function useShortcutKeys(opts: ShortcutKeysOptions) {
  const ref = useRef<Registration | null>(null);
  if (ref.current === null) ref.current = { id: Symbol('gv-shortcuts'), opts };
  ref.current.opts = opts;
  useEffect(() => {
    const reg = ref.current as Registration;
    registrations.push(reg);
    notify();
    return () => {
      const at = registrations.indexOf(reg);
      if (at >= 0) registrations.splice(at, 1);
      notify();
    };
  }, []);
  // Guide line follows tab/enabled changes without remounting.
  const guideSignature = JSON.stringify([
    opts.enabled !== false, opts.tab ?? null, !!opts.onNew, !!opts.onSave,
    !!opts.onSearch, !!opts.onClear, !!opts.enterChain,
    opts.extraGuideKeys ?? null, opts.guideKeys ?? undefined,
  ]);
  useEffect(() => { notify(); }, [guideSignature]);
}

/** Focus + select the first entry field of a form: an explicit
 *  [data-gv-first-field] wins, else the first visible enabled
 *  input/select/textarea inside the container (default: page main). */
export function focusFirstField(container?: HTMLElement | null) {
  const root = container ?? document.querySelector<HTMLElement>('main.gv-main') ?? document.body;
  const marked = root.querySelector<HTMLElement>('[data-gv-first-field]');
  const fields = Array.from(
    root.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])',
    ),
  ).filter((el) => el.offsetParent !== null);
  const el = marked && fields.includes(marked) ? marked : fields[0];
  if (!el) return;
  el.focus();
  if (el instanceof HTMLInputElement) el.select?.();
}

/** Focus + select a search field: explicit ref element, else the
 *  page's [data-gv-search] / legacy [data-hotkey="search"] field. */
export function focusSearchField(el?: HTMLElement | null) {
  const target = el ??
    document.querySelector<HTMLElement>('[data-gv-search]') ??
    document.querySelector<HTMLElement>('[data-hotkey="search"]');
  if (!target) return;
  target.focus();
  if (target instanceof HTMLInputElement) target.select();
}

/**
 * Record-page helper: the standard two-tab wiring in one call.
 * F2 on Existing switches to Create and focuses the first field;
 * F2 on Create saves; F8 focuses search (Existing) or the first
 * lookup field (Create, when searchFieldRef/onSearchCreate given,
 * else first field); Esc calls onClear.
 */
export function useRecordTabShortcuts(opts: {
  tab: 'create' | 'existing';
  onTabChange: (tab: 'create' | 'existing') => void;
  onSave?: () => void;
  saveEnabled?: boolean;
  /** Create-tab first field focus; default focusFirstField(). */
  focusFirst?: () => void;
  /** F8 target on Existing; default focusSearchField(). */
  onSearch?: () => void;
  /** F8 target on Create (first lookup field); default focusFirst. */
  onSearchCreate?: () => void;
  onClear?: () => void;
  enterChain?: boolean;
  enterLastField?: ShortcutKeysOptions['enterLastField'];
  extraGuideKeys?: GuideKey[];
  guideKeys?: GuideKey[] | null;
  enabled?: boolean;
  onF4?: () => void;
  onF9?: () => void;
  onF10?: () => void;
}) {
  const focusFirst = opts.focusFirst ?? (() => focusFirstField());
  useShortcutKeys({
    enabled: opts.enabled,
    tab: opts.tab,
    onNew: () => {
      opts.onTabChange('create');
      // Wait for the Create tab to render before focusing.
      requestAnimationFrame(() => setTimeout(focusFirst, 30));
    },
    onSave: opts.tab === 'create' ? opts.onSave : undefined,
    saveEnabled: opts.saveEnabled,
    onSearch: opts.tab === 'existing'
      ? (opts.onSearch ?? (() => focusSearchField()))
      : (opts.onSearchCreate ?? focusFirst),
    onClear: opts.onClear,
    enterChain: opts.enterChain,
    enterLastField: opts.enterLastField,
    extraGuideKeys: opts.extraGuideKeys,
    guideKeys: opts.guideKeys,
    onF4: opts.onF4,
    onF9: opts.onF9,
    onF10: opts.onF10,
  });
}

function guideKeysFor(opts: ShortcutKeysOptions): GuideKey[] {
  if (opts.guideKeys === null) return [];
  if (opts.guideKeys) return opts.guideKeys;
  const keys: GuideKey[] = [];
  if (opts.tab === 'existing' && opts.onNew) keys.push({ kbd: 'F2', label: 'New' });
  else if (opts.onSave) keys.push({ kbd: 'F2', label: 'Save' });
  if (opts.onSearch) keys.push({ kbd: 'F8', label: 'Search' });
  if (opts.enterChain) keys.push({ kbd: 'Enter', label: 'Next field' });
  if (opts.onClear) keys.push({ kbd: 'Esc', label: 'Close / Clear' });
  return [...keys, ...(opts.extraGuideKeys ?? [])];
}

/** The guide line itself — also exported for pages that place it
 *  themselves instead of using the shell-rendered one. */
export function ShortcutGuideLine({ keys }: { keys: GuideKey[] }) {
  if (keys.length === 0) return null;
  return (
    <p className="gv-guide-line" aria-label="Shortcut keys">
      {keys.map((k, i) => (
        <span key={`${k.kbd}-${i}`}>
          {i > 0 && ' · '}
          <kbd>{k.kbd}</kbd> {k.label}
        </span>
      ))}
    </p>
  );
}


type ChainField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Editable fields of a scope in DOM order (read-only/hidden/file and
 *  the universal Search box are not chain stops). */
function chainFields(scope: ParentNode): ChainField[] {
  return Array.from(
    scope.querySelectorAll<ChainField>(
      'input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"]):not([type="search"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])',
    ),
  ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
}

function focusChainField(el: ChainField) {
  el.focus();
  if (el instanceof HTMLInputElement) el.select?.();
}

/** An open search dropdown owns Enter/Esc (select / close-restore);
 *  every other handler must stand aside while it is open or holds
 *  unselected typed text. */
function comboboxOwnsKey(target: HTMLElement): boolean {
  return target.getAttribute?.('role') === 'combobox' &&
    (target.getAttribute('aria-expanded') === 'true' || target.getAttribute('aria-invalid') === 'true');
}

function anyComboboxOpen(): boolean {
  return !!document.querySelector('[role="combobox"][aria-expanded="true"]');
}

/** Topmost modal pop-up (stacked Details + confirmation: the last
 *  mounted is on top — querySelector alone would act on the one
 *  underneath). */
function topmostDialog(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]');
  return dialogs.length ? dialogs[dialogs.length - 1] : null;
}

/**
 * Enter inside a modal pop-up: next field within the pop-up, and on
 * the last field the pop-up's committing button (Enter confirms).
 * Buttons keep native Enter; textarea keeps its newline (Ctrl+Enter
 * confirms); an open search dropdown keeps its select/close keys.
 * Returns true when the key was consumed.
 */
function dialogEnter(e: KeyboardEvent, dialog: HTMLElement): boolean {
  const target = e.target as HTMLElement;
  if (target.tagName === 'BUTTON' || target.tagName === 'A') return false;
  if (comboboxOwnsKey(target)) return false;
  const confirm = () => { findDialogPrimaryButton(dialog)?.click(); };
  if (target instanceof HTMLTextAreaElement && !(e.ctrlKey || e.metaKey)) return false;
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) {
    // Focus on the pop-up shell itself: Enter confirms (print pop-up).
    if (dialog.contains(target)) { e.preventDefault(); confirm(); return true; }
    return false;
  }
  if (target instanceof HTMLInputElement && ['file', 'submit', 'button'].includes(target.type)) return false;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) { confirm(); return true; }
  const fields = chainFields(dialog);
  const idx = fields.indexOf(target as ChainField);
  const next = idx >= 0 ? fields[idx + 1] : undefined;
  if (next) focusChainField(next);
  else confirm();
  return true;
}

function enterNextField(e: KeyboardEvent, opts: ShortcutKeysOptions): boolean {
  const target = e.target as HTMLElement;
  if (comboboxOwnsKey(target)) return false;
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) return false;
  if (target instanceof HTMLInputElement && ['file', 'submit', 'button'].includes(target.type)) return false;
  const form = target.closest('form, [data-enter-chain]') as HTMLElement | null;
  if (!form) return false;
  const fields = chainFields(form);
  if (!fields.includes(target as ChainField) && target instanceof HTMLElement) fields.push(target as ChainField);
  const idx = fields.indexOf(target as any);
  if (idx < 0) return false;
  e.preventDefault();
  const next = fields[idx + 1];
  if (next) {
    next.focus();
    if (next instanceof HTMLInputElement) next.select?.();
  } else if (opts.enterLastField === 'save') {
    // Route through the Save button so the save-confirmation pop-up
    // (owner, 16 Dec 2026) applies exactly as on click. The form's own
    // Save first — a page-wide search can hit another form's button.
    if (opts.saveEnabled !== false) {
      const btn = findScopePrimaryButton(form) ?? findSaveButton();
      if (btn) btn.click();
      else if (opts.onSave) opts.onSave();
    }
  } else if (opts.enterLastField !== 'none') {
    (findScopePrimaryButton(form) ?? findSaveButton())?.focus();
  }
  return true;
}


/** Arrow Up/Down on a native <select> wraps at both ends and fires
 *  the same change a native arrow press would (React onChange). */
function wrapNativeSelect(e: KeyboardEvent, select: HTMLSelectElement) {
  if (select.disabled || select.multiple || e.altKey || e.metaKey || e.ctrlKey) return;
  const options = Array.from(select.options).filter((op) => !op.disabled);
  if (options.length === 0) return;
  e.preventDefault();
  const current = options.findIndex((op) => op.value === select.value);
  const d = e.key === 'ArrowDown' ? 1 : -1;
  const next = options[(current + d + options.length) % options.length];
  if (!next || next.value === select.value) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  setter?.call(select, next.value);
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function legacyHotkey(e: KeyboardEvent): boolean {
  const map: Record<string, string> = { F2: 'post', F8: 'search', F9: 'discount', F10: 'received' };
  const target = map[e.key];
  if (!target) return false;
  const el = document.querySelector<HTMLElement>(`[data-hotkey="${target}"]`);
  if (!el) return false;
  e.preventDefault();
  if (target === 'post') el.click();
  else {
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
  }
  return true;
}

/**
 * Mounted ONCE by the shell layout, above the page children. Owns the
 * global key listener and renders the active page's guide line.
 */
export function ShortcutKeysHost() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    listeners.add(bump);
    return () => { listeners.delete(bump); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A page/field handler that already consumed the key (its own
      // Enter chain, a selector) is never second-guessed.
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement;

      // 1. Modal pop-up priority. Esc never reaches here (dialog
      // shell capture handler stops it); guard anyway.
      const dialog = topmostDialog();
      if (dialog) {
        if (e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !(target instanceof HTMLTextAreaElement))) {
          e.preventDefault();
          findDialogPrimaryButton(dialog)?.click();
        } else if (e.key === 'Enter') {
          dialogEnter(e, dialog);
        } else if (e.key === 'F4' || e.key === 'F8' || e.key === 'F9' || e.key === 'F10') {
          e.preventDefault();
        } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && target instanceof HTMLSelectElement) {
          wrapNativeSelect(e, target);
        }
        return;
      }

      // Native <select>: arrows browse with wrap-around, like the
      // search dropdowns (the browser stops at both ends).
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && target instanceof HTMLSelectElement) {
        wrapNativeSelect(e, target);
        return;
      }

      const reg = activeRegistration();
      const o = reg?.opts;

      // 2. Page registration.
      if (o) {
        if (e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !(e.target instanceof HTMLTextAreaElement))) {
          if (o.tab === 'existing' && o.onNew) { e.preventDefault(); o.onNew(); return; }
          if (o.onSave) {
            e.preventDefault();
            if (o.saveEnabled !== false) {
              const btn = findSaveButton();
              if (btn) btn.click(); else o.onSave();
            }
            return;
          }
        } else if (e.key === 'F4' && o.onF4) {
          e.preventDefault(); o.onF4(); return;
        } else if (e.key === 'F8' && o.onSearch) {
          e.preventDefault(); o.onSearch(); return;
        } else if (e.key === 'F9' && o.onF9) {
          e.preventDefault(); o.onF9(); return;
        } else if (e.key === 'F10' && o.onF10) {
          e.preventDefault(); o.onF10(); return;
        } else if (e.key === 'Escape' && o.onClear) {
          if (!anyComboboxOpen()) { o.onClear(); return; }
        } else if (e.key === 'Enter' && o.enterChain && (!(e.ctrlKey || e.metaKey) || e.target instanceof HTMLTextAreaElement)) {
          if (enterNextField(e, o)) return;
        }
      }

      // 3. Legacy data-hotkey fallback (unmigrated pages, Confirm-post
      // pop-ups rendered inline rather than as modal dialogs).
      if (e.key === 'F2' || e.key === 'F4' || e.key === 'F8' || e.key === 'F9' || e.key === 'F10') {
        if (legacyHotkey(e)) return;
        // Function-key browser defaults never fire inside the app,
        // even where the key has no page action in this view.
        e.preventDefault();
        return;
      }

      // 4. Enter = next field, app-wide fallback for fields with no
      // chain of their own (filter selectors, inline panels, forms
      // the page did not wire): never an implicit form submit from a
      // mid-form field. Last field moves to the Save/primary button;
      // Enter again there saves. Search boxes blur (results are
      // already filtered live).
      if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
        if (comboboxOwnsKey(target)) return;
        if (target instanceof HTMLInputElement && target.type === 'search') {
          e.preventDefault();
          target.blur();
          return;
        }
        if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement) && !(target instanceof HTMLTextAreaElement)) return;
        if (target instanceof HTMLTextAreaElement) return; // newline
        if (target instanceof HTMLInputElement && ['file', 'submit', 'button'].includes(target.type)) return;
        const scope = (target.closest('form, [data-enter-chain], .gv-card, main') ?? document.body) as HTMLElement;
        const fields = chainFields(scope);
        const idx = fields.indexOf(target as ChainField);
        if (idx < 0) return;
        e.preventDefault();
        const next = fields[idx + 1];
        if (next) focusChainField(next);
        // Last field of a form/card moves to its Save/primary button;
        // a lone filter field in main simply stays (no stray button).
        else if (scope.tagName !== 'MAIN' && scope !== document.body) {
          (findScopePrimaryButton(scope) ?? findSaveButton())?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reg = activeRegistration();
  if (!reg) return null;
  return <ShortcutGuideLine keys={guideKeysFor(reg.opts)} />;
}
