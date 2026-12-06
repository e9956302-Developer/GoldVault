'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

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

function pickTarget(root: ParentNode): HTMLElement | null {
  const explicit = root.querySelector<HTMLElement>('[data-autofocus]');
  if (explicit && isVisible(explicit)) return explicit;
  const search = root.querySelector<HTMLElement>('[data-hotkey="search"]');
  if (search && isVisible(search)) return search;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(FIELD_SELECTOR))) {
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

function tryFocus(): boolean {
  if (dialogOpen()) return true;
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
// actively typing in are.
function focusPanelFirstField(scope: ParentNode): void {
  if (dialogOpen()) return;
  if (userInField()) return;
  const target = pickTarget(scope);
  if (!target) return;
  if (!target.matches(FIELD_SELECTOR) && !target.hasAttribute('data-autofocus')) return;
  target.focus();
  if (target instanceof HTMLInputElement && target.dataset.hotkey === 'search') target.select();
}

export default function AutoFocusFirst() {
  const pathname = usePathname();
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
            if (node instanceof HTMLElement && node.querySelector(FIELD_SELECTOR)) scopes.push(node);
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
