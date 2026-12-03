'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

// AutoFocusFirst (owner rule, Dec 2026): whenever a form or page opens,
// keyboard focus must land on a field/control so data entry can start
// without a mouse click. Mounted once in the root layout; runs on every
// route change. Target priority inside the page content:
//   1. an element the page marks with [data-autofocus]
//   2. the page's scan/search field ([data-hotkey="search"])
//   3. the first visible, enabled input / select / textarea
//   4. the first visible button or link (list/dashboard pages)
// It never steals focus: if the user is already in a field, or a modal
// dialog is open, it leaves focus alone. The public landing page (/) is
// excluded — reading visitors are not doing data entry.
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

function tryFocus(): boolean {
  // A modal dialog manages its own focus.
  if (document.querySelector('[role="dialog"][open], dialog[open]')) return true;
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && active.matches(FIELD_SELECTOR)) return true;
  const root = document.querySelector('.gv-main') ?? document.body;
  const target = pickTarget(root);
  if (!target) return false;
  target.focus();
  if (target instanceof HTMLInputElement && target.dataset.hotkey === 'search') target.select();
  return document.activeElement === target;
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
    return () => { window.clearTimeout(first); window.clearTimeout(second); };
  }, [pathname]);
  return null;
}
