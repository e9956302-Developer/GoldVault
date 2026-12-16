// Edit focus (owner rule, 16 Dec 2026): when Edit of any record is
// clicked and a tab / page / pop-up opens, keyboard focus must land on
// the FIRST EDITABLE field of the edit form — app-wide, all panels.
// Read-only, disabled and hidden fields (including non-editable
// auto/code fields) are skipped; if the first editable control is a
// search dropdown, select, checkbox, radio or date, that control is
// focused as-is. Existing text in a text-like field is selected so
// typing replaces it.
//
// This module is the one shared mechanism: AutoFocusFirst arms it on
// every Edit click (data-action="edit"/"rename" from the action
// registry, a plain "Edit" button such as cart-line Edit, or any
// element marked data-gv-edit-focus) and retries while the record
// loads, so focus lands after the form is populated, not before.
// ConfirmDialog also uses firstEditableField for its initial focus,
// so an edit form opened as a pop-up follows the same rule.
// A surface can opt a field out with data-gv-no-edit-focus; an Edit
// control carrying it (e.g. Gold Cast cart-line Edit, whose page focuses
// the Product field itself) does not arm the generic first-field focus.

export const EDITABLE_SELECTOR = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]):not([type="file"])',
  'select',
  'textarea',
  '[contenteditable="true"]',
  '[contenteditable=""]',
].join(', ');

const TEXT_LIKE_TYPES = new Set([
  'text', 'search', 'tel', 'url', 'email', 'password', 'number',
]);

interface FieldLike {
  tagName: string;
  type?: string;
  disabled?: boolean;
  readOnly?: boolean;
  dataset?: Record<string, string | undefined>;
  hasAttribute(name: string): boolean;
  getAttribute(name: string): string | null;
  closest(selector: string): unknown;
  getClientRects(): { length: number };
  focus(options?: { preventScroll?: boolean }): void;
  select?: () => void;
}

function asField(el: unknown): FieldLike {
  return el as FieldLike;
}

/** True when the element can actually be edited right now. */
export function isEditableField(el: HTMLElement): boolean {
  const field = asField(el);
  if (field.disabled || field.hasAttribute('disabled')) return false;
  if (field.getAttribute('aria-disabled') === 'true') return false;
  // Read-only inputs/textareas (auto codes, company name on branch
  // edit, party/branch on visit edit) are display, not entry.
  if ((field.tagName === 'INPUT' || field.tagName === 'TEXTAREA') && field.readOnly) return false;
  if (field.tagName === 'INPUT' && (field.type === 'hidden' || field.type === 'file')) return false;
  if (el.closest('[hidden], [inert], [data-gv-no-edit-focus]')) return false;
  try {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  } catch {
    // No computed style (non-browser harness): rects decide below.
  }
  return el.getClientRects().length > 0;
}

export interface FirstEditableOptions {
  /** Skip the list Search field (pager) — never an edit-form field. */
  excludeSearch?: boolean;
  /** Skip fields inside table bodies (inline row inputs), unless the
   *  scope itself is inside the table (inline rename). */
  excludeTableBody?: boolean;
  /** Skip fields inside a modal pop-up (handled as its own scope). */
  excludeDialog?: boolean;
}

function fieldExcluded(el: HTMLElement, scope: ParentNode, opts: FirstEditableOptions): boolean {
  if (opts.excludeSearch) {
    const field = asField(el);
    if (field.dataset?.hotkey === 'search') return true;
    if (field.tagName === 'INPUT' && field.type === 'search') return true;
  }
  if (opts.excludeDialog && el.closest('[role="dialog"][aria-modal="true"]')) return true;
  if (opts.excludeTableBody && el.closest('tbody')) {
    const scopeEl = scope as HTMLElement;
    const scopeInTable = typeof scopeEl.closest === 'function' && !!scopeEl.closest('tbody');
    if (!scopeInTable) return true;
  }
  if (el.closest('nav, header, [role="tablist"]')) return true;
  return false;
}

/** First editable field inside `scope`, in document order. */
export function firstEditableField(
  scope: ParentNode,
  opts: FirstEditableOptions = {},
): HTMLElement | null {
  const fields = Array.from(scope.querySelectorAll<HTMLElement>(EDITABLE_SELECTOR));
  // The scope itself may be the field (inline rename input added alone).
  const scopeEl = scope as HTMLElement;
  if (typeof scopeEl.matches === 'function' && scopeEl.matches(EDITABLE_SELECTOR)) {
    fields.unshift(scopeEl);
  }
  for (const el of fields) {
    if (fieldExcluded(el, scope, opts)) continue;
    if (isEditableField(el)) return el;
  }
  return null;
}

/** Focus a field and select its existing text where that is safe. */
export function focusEditableField(el: HTMLElement): boolean {
  el.focus();
  const field = asField(el);
  const selectable =
    field.tagName === 'TEXTAREA' ||
    (field.tagName === 'INPUT' && TEXT_LIKE_TYPES.has(field.type ?? 'text'));
  if (selectable && typeof field.select === 'function') {
    try {
      field.select();
    } catch {
      // Some input types reject select(); focus alone is correct.
    }
  }
  return typeof document === 'undefined' || document.activeElement === el;
}

/** Focus the first editable field inside `scope`; returns it or null. */
export function focusFirstEditable(
  scope: ParentNode,
  opts: FirstEditableOptions = {},
): HTMLElement | null {
  const target = firstEditableField(scope, opts);
  if (!target) return null;
  return focusEditableField(target) ? target : null;
}

/**
 * The Edit control that was activated, if any: registry Edit/Rename
 * action buttons, plain "Edit" buttons (cart lines), or anything a
 * page marks data-gv-edit-focus. Distinct actions that merely open an
 * editor elsewhere (Permissions, which scrolls to its own section)
 * are deliberately not Edit triggers.
 */
export function editTriggerFrom(target: EventTarget | null): HTMLElement | null {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return null;
  const control = el.closest<HTMLElement>('button, a[href], [role="button"]');
  if (!control) return null;
  if (asField(control).disabled || control.hasAttribute('disabled')) return null;
  if (control.hasAttribute('data-gv-no-edit-focus')) return null;
  if (control.hasAttribute('data-gv-edit-focus')) return control;
  const action = control.getAttribute('data-action');
  // Rename and Update-rate open the same kind of inline edit form.
  if (action === 'edit' || action === 'rename' || action === 'updateRate') return control;
  const label = (control.textContent ?? '').trim().replace(/\s+/g, ' ');
  if (label === 'Edit') return control;
  return null;
}

function isVisibleBox(el: HTMLElement): boolean {
  try {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  } catch {
    // Harness: fall through to rects.
  }
  return el.getClientRects().length > 0;
}

function compareDocumentOrder(a: HTMLElement, b: HTMLElement): number {
  if (a === b) return 0;
  const pos = a.compareDocumentPosition(b);
  // DOCUMENT_POSITION_FOLLOWING (4): b follows a.
  if (pos & 4) return -1;
  // DOCUMENT_POSITION_PRECEDING (2): b precedes a.
  if (pos & 2) return 1;
  return 0;
}

export interface EditTargetOptions {
  /** Subtrees added to the page since the Edit click. */
  addedScopes?: HTMLElement[];
  /** Modal pop-ups already open when Edit was clicked. */
  dialogsBefore?: Set<HTMLElement>;
  /** Edit was clicked inside a pop-up (Details footer). */
  triggerInDialog?: boolean;
}

/**
 * Where focus should go for an armed Edit click, or null to keep
 * waiting (record still loading, pop-up still closing). Priority:
 *   1. a newly opened modal pop-up form (topmost first)
 *   2. content that appeared since the click (tab switch, panel,
 *      inline rename) — earliest editable field in it
 *   3. the active Create/Edit tab segment (form already mounted,
 *      values only populated — e.g. cart-line Edit)
 *   4. the page main area
 * The list Search field, table-body row inputs and page chrome are
 * never chosen outside the inline-rename case.
 */
export function findEditTarget(
  doc: Document,
  opts: EditTargetOptions = {},
): HTMLElement | null {
  const dialogs = Array.from(
    doc.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
  ).filter(isVisibleBox);
  const newDialogs = dialogs.filter((d) => !opts.dialogsBefore?.has(d));
  if (newDialogs.length > 0) {
    // Edit opened a pop-up form: focus inside it, never behind it.
    // A pop-up with no editable field yet (still loading) means wait.
    for (let i = newDialogs.length - 1; i >= 0; i -= 1) {
      const target = firstEditableField(newDialogs[i], { excludeSearch: true });
      if (target) return target;
    }
    return null;
  }
  if (dialogs.length > 0 && opts.triggerInDialog) {
    // Details pop-up has not closed into the form yet — wait for it.
    return null;
  }

  const added = (opts.addedScopes ?? []).filter(
    (scope) => scope.isConnected && isVisibleBox(scope),
  );
  const addedTargets: HTMLElement[] = [];
  for (const scope of added) {
    const target = firstEditableField(scope, {
      excludeSearch: true,
      excludeTableBody: true,
      excludeDialog: true,
    });
    if (target) addedTargets.push(target);
  }
  if (addedTargets.length > 0) {
    addedTargets.sort(compareDocumentOrder);
    return addedTargets[0];
  }

  const main = doc.querySelector<HTMLElement>('.gv-main') ?? doc.body;
  if (!main) return null;

  // Active Create/Edit tab segments. An "Edit …" label wins; otherwise
  // a single active segment (cart-line Edit on the Create tab).
  const tablists = Array.from(
    main.querySelectorAll<HTMLElement>('[data-gv-record-tabs][data-gv-active-tab="create"]'),
  );
  const segmentTarget = (tablist: HTMLElement): HTMLElement | null => {
    const all = Array.from(main.querySelectorAll<HTMLElement>(EDITABLE_SELECTOR));
    const nextTablist = Array.from(
      main.querySelectorAll<HTMLElement>('[data-gv-record-tabs]'),
    ).find(
      (el) => el !== tablist && compareDocumentOrder(tablist, el) < 0,
    );
    for (const el of all) {
      if (compareDocumentOrder(tablist, el) >= 0) continue;
      if (nextTablist && compareDocumentOrder(el, nextTablist) >= 0) continue;
      if (fieldExcluded(el, main, { excludeSearch: true, excludeTableBody: true, excludeDialog: true })) continue;
      if (isEditableField(el)) return el;
    }
    return null;
  };
  for (const tablist of tablists) {
    const createTab = tablist.querySelector<HTMLElement>('[data-gv-tab="create"]');
    const label = (createTab?.textContent ?? '').trim();
    if (/^Edit\b/.test(label)) {
      const target = segmentTarget(tablist);
      if (target) return target;
    }
  }
  if (tablists.length === 1) {
    const target = segmentTarget(tablists[0]);
    if (target) return target;
  }

  return firstEditableField(main, {
    excludeSearch: true,
    excludeTableBody: true,
    excludeDialog: true,
  });
}
