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

export function SaveConfirmHost() {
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

  if (!pending) return null;
  const cancel = () => { setPending(null); pending.button.focus(); };
  const confirm = () => {
    const button = pending.button;
    setPending(null);
    button.dataset.gvSaveConfirmed = '1';
    button.click();
  };
  return (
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
        <ActionButton action="confirm" onClick={confirm}>Confirm</ActionButton>
      </div>
    </ConfirmDialog>
  );
}
