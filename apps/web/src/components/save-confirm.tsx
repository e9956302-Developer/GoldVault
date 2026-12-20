'use client';
// Save confirmation — all forms (owner, 16 Dec 2026): Enter/click/F2
// on Save (or Post / Save draft / Add / Create / Update …) opens a
// centred pop-up before anything is saved. Enter confirms, Esc
// cancels, focus returns to the Save button. One shared host mounted
// by the shell intercepts save-button clicks app-wide, so every form
// in every panel gets the same behaviour with no per-page wiring.
// Validation first: if the form already shows invalid/required-empty
// fields, the click proceeds untouched so the page lists its errors
// and no pop-up appears. Buttons inside dialogs/tables (delete,
// restore, draft-post confirmations already pop-ups) are untouched.
import { useEffect, useRef, useState } from 'react';
import { ActionButton, ConfirmDialog } from '@/components/record-actions';

const SAVE_TEXT = /^(save|add|create|update|post|submit|record|finalise|finalize|apply|set as branch rate|start visit|pay|receive|dispatch|deliver)\b/i;
const EXCLUDE_TEXT = /^(cancel|delete|restore|confirm|return|add (line|row|cart|right|evidence|deduction|standard)|create (return|new)|search|filter|export|print|history|close|open|edit|remove|new)\b/i;

interface Pending { button: HTMLButtonElement; title: string; figures: [string, string][] }

function buttonLabel(b: HTMLButtonElement): string {
  return (b.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function isSaveButton(b: HTMLButtonElement): boolean {
  if (b.disabled || b.closest('[role="dialog"], [role="tablist"], nav, tbody')) return false;
  if (b.getAttribute('role') === 'tab') return false;
  if (b.dataset.gvNoSaveConfirm !== undefined) return false;
  const label = buttonLabel(b);
  if (!label || EXCLUDE_TEXT.test(label)) return false;
  return b.type === 'submit' || SAVE_TEXT.test(label);
}

/** Visible save button on the page (for F2 / Enter-last-field routing
 *  through the same confirmation as a click). */
export function findSaveButton(): HTMLButtonElement | null {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .filter((b) => b.offsetParent !== null && isSaveButton(b));
  return buttons.find((b) => b.dataset.gvSave !== undefined) ?? buttons[0] ?? null;
}

/**
 * The primary action button INSIDE one form/panel (Enter on the last
 * field focuses it — owner, 17 Dec 2026, Counters page). Scoped to the
 * form so a page with several forms (HR) never focuses another form's
 * Save. Priority: [data-gv-save], submit with a save label, save label,
 * any submit, then the first enabled button that is not Cancel/Delete/
 * add-line style (inline panels: Open session, Verify, Preview…).
 */
export function findScopePrimaryButton(scope: HTMLElement): HTMLButtonElement | null {
  const buttons = Array.from(scope.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
    .filter((b) => b.offsetParent !== null && b.getAttribute('role') !== 'tab');
  if (buttons.length === 0) return null;
  const labelled = buttons.filter((b) => {
    const label = buttonLabel(b);
    return label !== '' && !EXCLUDE_TEXT.test(label);
  });
  return buttons.find((b) => b.dataset.gvSave !== undefined)
    ?? labelled.find((b) => b.type === 'submit' && SAVE_TEXT.test(buttonLabel(b)))
    ?? labelled.find((b) => SAVE_TEXT.test(buttonLabel(b)))
    ?? labelled.find((b) => b.type === 'submit')
    // Inline-panel primaries the save-confirm excludes (Open session,
    // Close session, Verify): first button that is not Cancel/Delete.
    ?? buttons.find((b) => !/^(cancel|delete|remove|close pop|back)\b/i.test(buttonLabel(b)))
    ?? null;
}

const DIALOG_PRIMARY_TEXT = /^(confirm|save|create|post|submit|apply|update|extend|assign|change plan|reset|verify|open session|start visit|pay|receive|dispatch|deliver|print|finalise|finalize|record|add (role|staff|plan|branch|company|account|employee))\b/i;

/**
 * The committing button of an open pop-up, for Enter-on-last-field and
 * F2 (owner shortcut audit, 20 Dec 2026): an explicit
 * [data-gv-dialog-primary] or legacy [data-hotkey="post"] wins; else a
 * confirm/save-style label — the last one when a Cancel button marks
 * this as a confirmation, or the only one in a form-bearing Details
 * pop-up (e.g. Create trial company). View-only Details footers
 * (Edit/Delete/Print/Restore…) never resolve, so Enter/F2 can never
 * fire a record action by accident.
 */
export function findDialogPrimaryButton(dialog: HTMLElement): HTMLButtonElement | null {
  const marked = dialog.querySelector<HTMLButtonElement>(
    '[data-gv-dialog-primary], [data-hotkey="post"]',
  );
  if (marked) return marked;
  const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
  const matches = buttons.filter((b) => DIALOG_PRIMARY_TEXT.test(buttonLabel(b)));
  if (matches.length === 0) return null;
  if (buttons.some((b) => buttonLabel(b) === 'Cancel')) return matches[matches.length - 1];
  const hasField = dialog.querySelector(
    'input:not([type="hidden"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])',
  );
  return hasField && matches.length === 1 ? matches[0] : null;
}

function formScope(b: HTMLElement): HTMLElement {
  return (b.closest('form') ?? b.closest('.gv-card') ?? document.querySelector('main.gv-main') ?? document.body) as HTMLElement;
}

function formInvalid(scope: HTMLElement): boolean {
  if (scope.querySelector('[aria-invalid="true"]:not([data-numeric-kind]):not([data-contact-kind]), [data-numeric-error], [data-contact-error]')) return true;
  const required = Array.from(scope.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[required]'))
    .filter((el) => !el.disabled && el.offsetParent !== null);
  return required.some((el) => !String(el.value ?? '').trim());
}

const FIGURE_LABEL = /name|party|customer|vendor|product|category|branch|counter|employee|gold|amount|total|rate|date|weight|qty|quantity|document|plan|company/i;

function collectFigures(scope: HTMLElement): [string, string][] {
  const out: [string, string][] = [];
  const seen = new Set<string>();
  scope.querySelectorAll<HTMLElement>('.gv-field').forEach((field) => {
    if (out.length >= 6) return;
    const label = field.querySelector('label')?.textContent?.replace(/\s+/g, ' ').trim();
    const input = field.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea');
    if (!label || !input || !FIGURE_LABEL.test(label)) return;
    const value = input instanceof HTMLSelectElement
      ? input.selectedOptions[0]?.textContent?.trim()
      : String(input.value ?? '').trim();
    if (!value || seen.has(label)) return;
    seen.add(label);
    out.push([label, value]);
  });
  return out;
}


// ---------------------------------------------------------------------------
// Auto-focus first error (owner, 20 Dec 2026): a failed save/validation
// anywhere — form, pop-up, search selector — lands focus on the FIRST
// invalid field in DOM order, text selected, scrolled into view, while
// every error stays shown together. One shared host watches save
// attempts (Save/Post/… button clicks, dialog Confirm clicks, form
// submits, F2/Ctrl+Enter) and, once the page has rendered its errors,
// focuses: marked-invalid fields (aria-invalid, numeric/contact guard
// errors, unselected selector text), required-empty fields in the
// form, or — for a plain error banner — the field its text names.
// A successful save is left alone (no error banner, form cleared or
// closed), and the operator typing/clicking elsewhere cancels the
// pending focus so it never steals the cursor mid-correction.
type ErrorField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function errorTexts(): Set<string> {
  const out = new Set<string>();
  document.querySelectorAll<HTMLElement>('.gv-error, [role="alert"]:not(.gv-num-error)').forEach((el) => {
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text && el.getClientRects().length > 0) out.add(text);
  });
  return out;
}

function fieldVisible(el: ErrorField): boolean {
  return !el.disabled && !(el as HTMLInputElement).readOnly &&
    el.getClientRects().length > 0 &&
    !(el instanceof HTMLInputElement && ['hidden', 'file', 'submit', 'button', 'search'].includes(el.type));
}

function fieldLabel(el: ErrorField): string {
  const labelled = el.getAttribute('aria-label')
    ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent : null)
    ?? el.closest('.gv-field')?.querySelector('label')?.textContent
    ?? el.closest('label')?.textContent
    ?? (el as HTMLInputElement).placeholder
    ?? '';
  return labelled.replace(/\s+/g, ' ').replace(/\*/g, '').replace(/\(optional\)/i, '').trim().toLowerCase();
}

export function focusFirstInvalidField(scope: HTMLElement, newErrors: string[]): boolean {
  const main = (document.querySelector('main.gv-main') ?? document.body) as HTMLElement;
  // Never focus a field behind an open pop-up (or in another pop-up).
  const inScopeDialog = (el: ErrorField) => {
    const dialog = el.closest('[role="dialog"]');
    return !dialog || scope === dialog || scope.contains(el);
  };
  const marked = Array.from(main.querySelectorAll<ErrorField>(
    '[aria-invalid="true"], [data-numeric-error], [data-contact-error]',
  )).filter((el) => fieldVisible(el) && inScopeDialog(el));
  const requiredEmpty = Array.from(scope.querySelectorAll<ErrorField>('[required]'))
    .filter((el) => fieldVisible(el) && !String(el.value ?? '').trim());
  // Fields named by the error banner join the candidates (an empty
  // selector has no required/marked flag of its own): per error
  // segment, the longest label it starts with / names before a colon
  // wins, so "Company name is required" never matches a "Company"
  // picker sitting earlier in the form.
  const labelMatched: ErrorField[] = [];
  if (newErrors.length > 0) {
    const fields = Array.from(main.querySelectorAll<ErrorField>('input, select, textarea'))
      .filter((el) => fieldVisible(el) && inScopeDialog(el));
    for (const segment of newErrors.join(' ').toLowerCase().split(/\.\s+/)) {
      let best: ErrorField | undefined;
      let bestLen = 2;
      for (const el of fields) {
        const label = fieldLabel(el);
        if (label.length > bestLen && (segment.startsWith(label) || segment.includes(`${label}:`))) {
          best = el; bestLen = label.length;
        }
      }
      if (best) labelMatched.push(best);
    }
  }
  const candidates = [...new Set([...marked, ...requiredEmpty, ...labelMatched])]
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? -1 : 1);
  let target: ErrorField | undefined = candidates[0];
  if (!target && newErrors.length > 0) {
    target = Array.from(scope.querySelectorAll<ErrorField>('[role="combobox"]'))
      .find((el) => fieldVisible(el) && !String(el.value ?? '').trim());
  }
  if (!target) return false;
  target.dispatchEvent(new CustomEvent('gv-numeric-show'));
  target.dispatchEvent(new CustomEvent('gv-contact-show'));
  target.focus({ preventScroll: true });
  if ((target instanceof HTMLInputElement && !['date', 'checkbox', 'radio'].includes(target.type)) ||
      target instanceof HTMLTextAreaElement) {
    target.select?.();
  }
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  return true;
}

function useFirstErrorFocus() {
  useEffect(() => {
    let timers: number[] = [];
    let cancelled = false;
    const cancel = () => { cancelled = true; timers.forEach((id) => window.clearTimeout(id)); timers = []; };
    const onUserKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' || e.key === 'Backspace' || e.key === 'Delete' || e.key.length === 1) cancel();
    };
    const schedule = (scope: HTMLElement, requireErrorText: boolean) => {
      cancel();
      cancelled = false;
      const before = errorTexts();
      // Validation renders synchronously or after a server round-trip;
      // check a few times, stop at the first focus or user takeover.
      for (const delay of [60, 350, 1000, 2200]) {
        timers.push(window.setTimeout(() => {
          if (cancelled) return;
          // Save-confirmation (or any) pop-up open over the form:
          // its own Confirm click re-schedules with the pop-up scope.
          const openDialog = document.querySelector('[role="dialog"][aria-modal="true"]');
          if (openDialog && scope !== openDialog && !openDialog.contains(scope)) return;
          const now = errorTexts();
          const fresh = [...now].filter((text) => !before.has(text));
          const markedInScope = !!scope.querySelector('[aria-invalid="true"], [data-numeric-error], [data-contact-error]');
          if (requireErrorText && now.size === 0) return;
          if (now.size === 0 && !markedInScope) return;
          if (focusFirstInvalidField(scope, fresh.length ? fresh : [...now])) cancel();
        }, delay));
      }
    };
    const onClick = (e: MouseEvent) => {
      const button = (e.target as HTMLElement).closest?.('button') as HTMLButtonElement | null;
      if (!button || button.disabled) return;
      const dialog = button.closest<HTMLElement>('[role="dialog"][aria-modal="true"]');
      if (dialog) {
        if (button.dataset.gvDialogPrimary !== undefined || button.dataset.hotkey === 'post') {
          schedule(dialog, false);
        }
        return;
      }
      if (isSaveButton(button)) schedule(formScope(button), false);
    };
    const onSubmit = (e: Event) => {
      const form = e.target as HTMLElement;
      if (form instanceof HTMLFormElement) schedule(form, false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
        const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
        schedule(dialog ?? (document.querySelector('main.gv-main') ?? document.body) as HTMLElement, true);
      }
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('keydown', onUserKey, true);
    document.addEventListener('pointerdown', cancel, true);
    return () => {
      cancel();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keydown', onUserKey, true);
      document.removeEventListener('pointerdown', cancel, true);
    };
  }, []);
}

/** Mounted by the shell (inside SaveConfirmHost) and by the auth
 *  pages, which live outside the shell. */
export function FirstErrorFocusHost() {
  useFirstErrorFocus();
  return null;
}

// Success popup (owner, 20 Dec 2026): every successful save/post/draft/
// delete/restore/complete shows its message in a centred pop-up, never
// as a duplicate inline line. Pages tag their success notice with
// data-gv-success (hidden by CSS); this host observes it app-wide.
// Closing (OK/Enter/Esc/backdrop) returns a create/save flow to a fresh
// Create/New form with control in the first field; update/delete/restore
// flows return to Existing with Search focused; settings stay in place.
function useSuccessPopup() {
  const [queue, setQueue] = useState<{ text: string; mode: 'new' | 'list' | 'stay' }[]>([]);
  useEffect(() => {
    const scan = () => {
      document.querySelectorAll<HTMLElement>('[data-gv-success]').forEach((el) => {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!text || el.dataset.gvSuccessSeen === text) return;
        el.dataset.gvSuccessSeen = text;
        const list = /\b(updated|deleted|restored|completed|snoozed|marked|activated|deactivated|suspended|reactivated|cancelled|rejected|verified|closed|reopened|assigned|extended|renewed|converted|reset|renamed|revoked|approved)\b/i.test(text);
        const fresh = /\b(created|added|posted|draft|recorded|opened|started|dispatched|delivered|finalised|finalized)\b/i.test(text);
        const activeTab = document.querySelector<HTMLElement>('[data-gv-record-tabs] [aria-selected="true"]');
        const mode = list && !fresh ? 'list' : fresh || activeTab?.dataset.gvTab === 'create' ? 'new' : activeTab ? 'list' : 'stay';
        setQueue((q) => [...q, { text, mode }]);
      });
    };
    const observer = new MutationObserver(scan);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    scan();
    return () => observer.disconnect();
  }, []);
  const current = queue[0];
  if (!current) return null;
  const close = () => {
    setQueue((q) => q.slice(1));
    window.setTimeout(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const tab = current.mode === 'stay' ? null :
        document.querySelector<HTMLButtonElement>(`[data-gv-tab="${current.mode === 'new' ? 'create' : 'existing'}"]`);
      tab?.click();
      window.setTimeout(() => {
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        const main = document.querySelector('main.gv-main') ?? document.body;
        const fields = Array.from(main.querySelectorAll<HTMLElement>('input, select, textarea'))
          .filter((el) => !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly && el.getClientRects().length > 0 && !(el instanceof HTMLInputElement && ['hidden','file','submit','button'].includes(el.type)));
        const target = current.mode === 'list'
          ? fields.find((el) => el.dataset.hotkey === 'search' || (el as HTMLInputElement).type === 'search' || (el as HTMLInputElement).placeholder?.startsWith('Search')) ?? fields[0]
          : main.querySelector<HTMLElement>('[data-autofocus]') ?? fields.find((el) => (el as HTMLInputElement).type !== 'search') ?? fields[0];
        target?.focus();
        if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) target.select?.();
      }, 220);
    }, 60);
  };
  return (
    <ConfirmDialog title="Success" onCancel={close} initialFocus="confirm">
      <p role="status" style={{ margin: '0 0 0.9rem', maxWidth: '34rem' }}>{current.text}</p>
      <div className="gv-dialog-actions">
        <ActionButton action="confirm" dialogPrimary onClick={close}>OK</ActionButton>
      </div>
    </ConfirmDialog>
  );
}

export function SaveConfirmHost() {
  useFirstErrorFocus();
  const success = useSuccessPopup();
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const button = target.closest?.('button') as HTMLButtonElement | null;
      if (!button) return;
      // Confirmed re-click first: confirm() clicks synchronously,
      // before the pending state clears, so this must not sit behind
      // the pending guard — otherwise the flag stays on a persistent
      // Save button and its NEXT save skips the confirmation.
      if (button.dataset.gvSaveConfirmed !== undefined) {
        delete button.dataset.gvSaveConfirmed;
        return; // confirmed re-click: let the page handler run
      }
      if (pendingRef.current) return;
      if (!isSaveButton(button)) return;
      const scope = formScope(button);
      if (formInvalid(scope)) return; // page shows its errors first
      e.preventDefault();
      e.stopPropagation();
      button.focus();
      const label = buttonLabel(button).replace(/…$/, '');
      setPending({
        button,
        title: label.endsWith('?') ? label : `${label}?`,
        figures: collectFigures(scope),
      });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  if (!pending) return success;
  const cancel = () => { setPending(null); pending.button.focus(); };
  const confirm = () => {
    const button = pending.button;
    setPending(null);
    button.dataset.gvSaveConfirmed = '1';
    button.click();
  };
  return (<>{success}
    <ConfirmDialog title={pending.title} onCancel={cancel} initialFocus="confirm">
      {pending.figures.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '0.25rem 1rem', marginBottom: '0.9rem' }}>
          {pending.figures.map(([label, value]) => (
            <span key={label} style={{ display: 'contents' }}>
              <span className="gv-muted">{label}</span>
              <strong>{value}</strong>
            </span>
          ))}
        </div>
      )}
      <div className="gv-dialog-actions">
        <ActionButton action="cancel" onClick={cancel}>Cancel</ActionButton>
        <ActionButton action="confirm" dialogPrimary onClick={confirm}>Confirm</ActionButton>
      </div>
    </ConfirmDialog></>
  );
}
