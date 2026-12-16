'use client';

// RecordTabs (owner rule, 10 Dec 2026): every record page in every panel
// (SaaS Admin, Company Admin, Employee) carries two tabs —
// "Create New <thing>" and "Existing <things>" — instead of stacking the
// form above the list. One shared component so the look, keyboard
// behaviour and labels are identical everywhere. The page owns the tab
// state: master/admin pages open on Existing, transaction pages on
// Create; Edit switches to the first tab (relabelled "Edit <thing>") and
// saving or cancelling returns to Existing.
//
// Tab focus (owner rule, 16 Dec 2026): activating a tab — mouse click or
// arrow key, including re-clicking the already-active tab — lands the
// cursor in that tab's content: Existing/History → its Search field,
// Create/Edit → the page's defined default control ([data-autofocus]) or
// otherwise the first enabled editable field, text selected. Scoped to
// this tablist's segment (content after it, before the next tablist on
// multi-section pages), so Sales/Openings/HR sections never focus each
// other's fields. Never steals focus from a pop-up, from a control the
// user clicked inside the content, or when the page blocked the switch
// (e.g. unsaved-changes guard). Page-load focus stays with
// AutoFocusFirst; F2 keeps its own wiring to the same targets.
import { useEffect, useRef } from 'react';

export type RecordTabKey = 'create' | 'existing';

const FIELD_SELECTOR = [
  'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"])',
  'select',
  'textarea',
].join(', ');
const SEARCH_SELECTOR =
  'input[data-hotkey="search"], input[type="search"], input[placeholder^="Search"]';

function isFocusableField(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  if ((el as HTMLInputElement).readOnly) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

/** Elements of `selector` inside this tablist's segment of the page. */
function segmentElements(root: HTMLElement, selector: string): HTMLElement[] {
  const main = root.closest('main') ?? document.body;
  const nextTablist = Array.from(
    main.querySelectorAll<HTMLElement>('[data-gv-record-tabs]'),
  ).find(
    (el) =>
      el !== root &&
      (root.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  return Array.from(main.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if ((root.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) === 0)
      return false;
    if (
      nextTablist &&
      (el.compareDocumentPosition(nextTablist) & Node.DOCUMENT_POSITION_FOLLOWING) === 0
    )
      return false;
    return true;
  });
}

function pickTabTarget(root: HTMLElement, tab: RecordTabKey): HTMLElement | null {
  if (tab === 'existing') {
    const search = segmentElements(root, SEARCH_SELECTOR).find(isFocusableField);
    if (search) return search;
  } else {
    const defined = segmentElements(root, '[data-autofocus]').find(isFocusableField);
    if (defined) return defined;
  }
  return (
    segmentElements(root, FIELD_SELECTOR)
      .filter((el) => !(el instanceof HTMLInputElement && el.type === 'search'))
      .find(isFocusableField) ?? null
  );
}

export function RecordTabs({
  createLabel,
  existingLabel,
  active,
  onChange,
}: {
  createLabel: string;
  existingLabel: string;
  active: RecordTabKey;
  onChange: (tab: RecordTabKey) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const existingRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const timersRef = useRef<number[]>([]);

  useEffect(() => () => timersRef.current.forEach((t) => window.clearTimeout(t)), []);

  // Focus after the switched tab renders; one later retry for content
  // that appears after a fetch. Each attempt stands aside if a pop-up
  // opened, the page blocked the switch, or the user has already placed
  // focus on a specific control inside the content.
  function scheduleTabFocus(tab: RecordTabKey) {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
    const attempt = (force: boolean) => {
      const root = rootRef.current;
      if (!root || activeRef.current !== tab) return;
      if (document.querySelector('[role="dialog"]')) return;
      // First attempt runs right after the user's tab activation, so any
      // field focus is leftover from the previous tab. The retry must not
      // override a page-defined default focus or a control the user has
      // since clicked inside the content.
      if (!force) {
        const current = document.activeElement as HTMLElement | null;
        const focusUnplaced =
          !current ||
          current === document.body ||
          current === createRef.current ||
          current === existingRef.current ||
          current.getClientRects().length === 0;
        if (!focusUnplaced) return;
      }
      const target = pickTabTarget(root, tab);
      if (!target) return;
      target.focus();
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        target.select?.();
      }
    };
    requestAnimationFrame(() => attempt(true));
    timersRef.current.push(window.setTimeout(() => attempt(false), 180));
  }

  function activate(tab: RecordTabKey) {
    onChange(tab);
    scheduleTabFocus(tab);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    activate(active === 'create' ? 'existing' : 'create');
  }

  return (
    <div ref={rootRef} className="gv-record-tabs" role="tablist" data-gv-record-tabs data-gv-active-tab={active} onKeyDown={onKeyDown}>
      <button
        ref={createRef}
        type="button"
        role="tab"
        data-gv-tab="create"
        aria-selected={active === 'create'}
        tabIndex={active === 'create' ? 0 : -1}
        className={`gv-record-tab${active === 'create' ? ' is-active' : ''}`}
        onClick={() => activate('create')}
      >
        {createLabel}
      </button>
      <button
        ref={existingRef}
        type="button"
        role="tab"
        data-gv-tab="existing"
        aria-selected={active === 'existing'}
        tabIndex={active === 'existing' ? 0 : -1}
        className={`gv-record-tab${active === 'existing' ? ' is-active' : ''}`}
        onClick={() => activate('existing')}
      >
        {existingLabel}
      </button>
    </div>
  );
}
