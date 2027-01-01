'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import {
  EDITABLE_SELECTOR,
  editTriggerFrom,
  findEditTarget,
  focusEditableField,
} from '@/lib/edit-focus';

// AutoFocusFirst (owner rule, Dec 2026; strengthened 6 Dec 2026): when a
// page is opened — and when a form/panel opens INSIDE a page (Create mode,
// New/Edit panels on list pages) — keyboard focus must land on the form's
// FIRST field by default, unless the page marks a different start field.
// Mounted once in the root layout; runs on every route change and watches
// the page content for newly-appearing forms. Target priority:
//   1. an element the page marks with [data-autofocus]
//   2. the page's scan/search field ([data-hotkey="search"])
//   3. the first visible, enabled input / select / textarea
//   4. the first visible button or link (list/dashboard pages, route
//      changes only — panel appearances focus fields, never buttons)
// It never steals focus from a field the user is already in, and never
// fights a modal dialog. The public landing page (/) is excluded.
//
// Edit focus (owner rule, 16 Dec 2026): clicking Edit of any record —
// tab switch, page, or pop-up, all panels — lands focus on the FIRST
// EDITABLE field of the edit form (read-only/disabled/hidden skipped,
// text selected), after the record has loaded. This is armed on the
// Edit click itself (see lib/edit-focus) and retries while an async
// edit load populates the form; it stands aside the moment the user
// types, tabs, or clicks elsewhere, so it never steals focus. While
// an Edit is armed, the generic panel/route focus above defers to it.
// Cancelling an edit whose focus would otherwise be lost returns
// focus to the Edit button (or its row's Edit button after a remount);
// pop-up close already returns focus via the dialog shell.
const FIELD_SELECTOR = [
  'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"])',
  'select',
  'textarea',
].join(', ');

function isVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  if ((el as HTMLInputElement).readOnly) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

function pickTarget(root: ParentNode, editableFields = false): HTMLElement | null {
  const explicit = root.querySelector<HTMLElement>('[data-autofocus]');
  if (explicit && isVisible(explicit)) return explicit;
  const search = root.querySelector<HTMLElement>('[data-hotkey="search"]');
  if (search && isVisible(search)) return search;
  const selector = editableFields ? EDITABLE_SELECTOR : FIELD_SELECTOR;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
    if (isVisible(el)) return el;
  }
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('button, a[href]'))) {
    if (isVisible(el)) return el;
  }
  return null;
}

function dialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"][open], dialog[open]');
}

function userInField(): boolean {
  const active = document.activeElement as HTMLElement | null;
  return !!active && active !== document.body && active.matches(FIELD_SELECTOR);
}

// ---- Edit focus arming -------------------------------------------------

interface PendingEdit {
  trigger: HTMLElement;
  rowText: string;
  pathname: string;
  dialogsBefore: Set<HTMLElement>;
  triggerInDialog: boolean;
  addedScopes: HTMLElement[];
  timers: number[];
  focusedTarget: HTMLElement | null;
}

interface LastEdit {
  trigger: HTMLElement;
  rowText: string;
  pathname: string;
  at: number;
}

let pendingEdit: PendingEdit | null = null;
let lastEdit: LastEdit | null = null;

function rowTextOf(el: HTMLElement): string {
  const row = el.closest('tr');
  return row ? (row.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 160) : '';
}

function clearPendingEdit(): void {
  if (!pendingEdit) return;
  pendingEdit.timers.forEach((t) => window.clearTimeout(t));
  pendingEdit = null;
}

function attemptEditFocus(pending: PendingEdit, isLast: boolean): void {
  if (pendingEdit !== pending) return;
  pending.addedScopes = pending.addedScopes.filter((s) => s.isConnected);
  const target = findEditTarget(document, {
    addedScopes: pending.addedScopes,
    dialogsBefore: pending.dialogsBefore,
    triggerInDialog: pending.triggerInDialog,
  });
  if (target) {
    // Re-running focus on the same field re-selects text that arrived
    // with the async record load; a different target means an earlier
    // field became editable once loading finished. Either way the
    // user has not typed/clicked/tabbed (that disarms us), so moving
    // focus here cannot steal it.
    focusEditableField(target);
    pending.focusedTarget = target;
    lastEdit = {
      trigger: pending.trigger,
      rowText: pending.rowText,
      pathname: pending.pathname,
      at: Date.now(),
    };
  }
  if (isLast) clearPendingEdit();
}

function armEditFocus(trigger: HTMLElement, pathname: string): void {
  clearPendingEdit();
  const pending: PendingEdit = {
    trigger,
    rowText: rowTextOf(trigger),
    pathname,
    dialogsBefore: new Set(
      Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')),
    ),
    triggerInDialog: !!trigger.closest('[role="dialog"][aria-modal="true"]'),
    addedScopes: [],
    timers: [],
    focusedTarget: null,
  };
  pendingEdit = pending;
  // Immediate attempt for synchronous tab/panel switches, then retries
  // covering async record loads (detail fetch before the form mounts
  // or populates). Each stands aside if the user has taken over.
  const delays = [0, 60, 180, 450, 1000, 2000, 3500, 5500];
  delays.forEach((delay, i) => {
    const isLast = i === delays.length - 1;
    if (delay === 0) {
      requestAnimationFrame(() => attemptEditFocus(pending, isLast));
    } else {
      pending.timers.push(
        window.setTimeout(() => attemptEditFocus(pending, isLast), delay),
      );
    }
  });
}

function focusUnplaced(): boolean {
  const active = document.activeElement as HTMLElement | null;
  return (
    !active ||
    active === document.body ||
    !active.isConnected ||
    active.getClientRects().length === 0
  );
}

// Cancel/Close of an edit form: if focus would be lost (the form and
// its Cancel button unmount), return it to the Edit button that opened
// the form — the same node if it survived, else the remounted row's
// Edit button matched by row text. Pop-up close is handled by the
// dialog shell first; this only acts when focus is still unplaced.
function scheduleCancelReturn(pathname: string): void {
  const edit = lastEdit;
  if (!edit || edit.pathname !== pathname) return;
  if (Date.now() - edit.at > 10 * 60 * 1000) return;
  const attempt = () => {
    if (!focusUnplaced()) return;
    if (edit.trigger.isConnected && isVisible(edit.trigger)) {
      edit.trigger.focus();
      return;
    }
    if (!edit.rowText) return;
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button[data-action="edit"], button[data-action="rename"], button[data-action="updateRate"]',
      ),
    );
    const match = candidates.find(
      (c) => isVisible(c) && rowTextOf(c) === edit.rowText,
    );
    match?.focus();
  };
  window.setTimeout(attempt, 60);
  window.setTimeout(attempt, 300);
}

// The shell navigation owns focus while the drawer is open or the
// hamburger itself is focused (owner defect, 1 Jan 2027): the route
// timers / panel watch used to steal focus to a dashboard button
// ~1s after load, so Enter after opening/closing the drawer at
// ~980px activated that button instead of the nav toggle.
function navOwnsFocus(): boolean {
  if (document.querySelector('.gv-sidebar.is-open')) return true;
  const active = document.activeElement as HTMLElement | null;
  return !!active?.closest?.('.gv-menu-btn');
}

function tryFocus(): boolean {
  if (pendingEdit) return true;
  if (dialogOpen()) return true;
  if (navOwnsFocus()) return true;
  if (userInField()) return true;
  const root = document.querySelector('.gv-main') ?? document.body;
  const target = pickTarget(root);
  if (!target) return false;
  target.focus();
  if (target instanceof HTMLInputElement && target.dataset.hotkey === 'search') target.select();
  return document.activeElement === target;
}

// A form/panel has just appeared inside the page (Create mode switched
// in, a New/Edit panel opened, a form rendered after its data fetch):
// move focus to its first field. Focus sitting on the button that opened
// the panel is expected and is NOT protected — fields the user is
// actively typing in are. An armed Edit click owns focus instead.
function focusPanelFirstField(scope: ParentNode): void {
  if (pendingEdit) return;
  if (dialogOpen()) return;
  if (navOwnsFocus()) return;
  if (userInField()) return;
  const target = pickTarget(scope, true);
  if (!target) return;
  if (!target.matches(EDITABLE_SELECTOR) && !target.hasAttribute('data-autofocus')) return;
  target.focus();
  if (target instanceof HTMLInputElement && target.dataset.hotkey === 'search') target.select();
}

export default function AutoFocusFirst() {
  const pathname = usePathname();

  // Edit arming: one capture listener for the whole application, so
  // every Edit surface (row, Details footer, cart line, inline rename)
  // is covered without per-page wiring. Click also fires for Enter /
  // Space activation of a focused Edit button.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const trigger = editTriggerFrom(event.target);
      if (trigger) {
        armEditFocus(trigger, window.location.pathname);
        return;
      }
      const control = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(
        'button, a[href], [role="button"]',
      );
      const label = (control?.textContent ?? '').trim().replace(/\s+/g, ' ');
      if (label === 'Cancel' || label === 'Cancel edit' || label === 'Close') {
        clearPendingEdit();
        scheduleCancelReturn(window.location.pathname);
      }
    };
    // The user taking over disarms pending retries: typing, Tab/Enter
    // navigation, Escape, or clicking anywhere else.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!pendingEdit) return;
      if (
        event.key === 'Tab' ||
        event.key === 'Enter' ||
        event.key === 'Escape' ||
        event.key === 'Backspace' ||
        event.key === 'Delete' ||
        event.key.length === 1
      ) {
        // Activation keys on the Edit button fire before the click
        // that arms us, and re-activating Edit re-arms — so any of
        // these after arming is the user taking over.
        clearPendingEdit();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!pendingEdit) return;
      if (pendingEdit.trigger.contains(event.target as Node)) return;
      clearPendingEdit();
    };
    // Collect content appearing while an Edit is armed (tab switch,
    // async form mount, pop-up) so findEditTarget can scope to it.
    const observer = new MutationObserver((records) => {
      if (!pendingEdit) return;
      for (const rec of records) {
        rec.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement && pendingEdit) {
            if (pendingEdit.addedScopes.length < 200) {
              pendingEdit.addedScopes.push(node);
            }
          }
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      clearPendingEdit();
    };
  }, []);

  useEffect(() => {
    if (pathname === '/') return;
    // Forms often render after their data fetch, so try shortly after the
    // route change and once more a beat later — but only while focus is
    // still nowhere (tryFocus returns true once the user/focus is placed).
    const first = window.setTimeout(() => { tryFocus(); }, 250);
    const second = window.setTimeout(() => { tryFocus(); }, 1000);
    // Panel watch: most pages are list + inline create/edit on ONE route,
    // so opening a form does not change the path. When new content
    // containing a field appears, focus that form's first field.
    const root = document.querySelector('.gv-main');
    let pending: number | null = null;
    let observer: MutationObserver | null = null;
    if (root) {
      observer = new MutationObserver((records) => {
        const scopes: ParentNode[] = [];
        for (const rec of records) {
          rec.addedNodes.forEach((node) => {
            if (node instanceof HTMLElement && node.querySelector(EDITABLE_SELECTOR)) scopes.push(node);
          });
        }
        if (scopes.length === 0) return;
        if (pending !== null) window.clearTimeout(pending);
        pending = window.setTimeout(() => {
          pending = null;
          for (const scope of scopes) focusPanelFirstField(scope);
        }, 60);
      });
      observer.observe(root, { childList: true, subtree: true });
    }
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(second);
      if (pending !== null) window.clearTimeout(pending);
      observer?.disconnect();
    };
  }, [pathname]);
  return null;
}
