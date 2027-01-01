'use client';

// Record actions (owner pattern, 10 Dec 2026 — Existing Plans is the
// reference): the shared anatomy of every "Existing" panel, extracted
// from the Subscription Plans page in Batch 0 of the Existing-panels
// rollout so no page re-implements it. Distinct colour + icon per
// action app-wide (ACTION_REGISTRY below) — inline SVG icons plus
// text labels, never emoji. The
// two-per-row grid itself is the shared table CSS (last-cell buttons
// and .gv-action-stack; owner, 11 Dec 2026); ActionStack wraps
// grouped buttons in the action cell.
import { useEffect, useRef, useState } from 'react';
import { hasActionRight, useMyRevokedRights, useMyRights } from './permission-matrix';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { firstEditableField, focusEditableField } from '@/lib/edit-focus';

// Distinct colour + icon per action (owner, 11 Dec 2026): every
// distinct action in the application has its own registry entry —
// colour and inline SVG icon — used identically on every page and
// panel. The old shared buckets (positive/modify/destructive/neutral)
// are deleted; an unregistered action falls back to neutral grey with
// a developer warning, never to a look-alike colour. Button design is
// one consistent shape (tinted background, 1px border, icon + label in
// the action colour, hover deepens, focus ring in the action colour —
// .gv-action-btn in globals.css, which also lightens the colour on
// the Midnight dark theme). Two deliberate exceptions: Confirm is a
// solid green fill with white text (the committing action in every
// pop-up); Cancel is quiet neutral grey outline. Colour is never the
// only signal — icon plus text label remain on every button.
function actionIcon(paths: string[]) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export const ACTION_REGISTRY = {
  // Viewing / plan work — blues and violets
  details: { color: '#2563eb', icon: actionIcon(['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z']) },
  open: { color: '#0284c7', icon: actionIcon(['M7 17 17 7', 'M8 7h9v9']) },
  history: { color: '#4f46e5', icon: actionIcon(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l3 2']) },
  print: { color: '#475569', icon: actionIcon(['M6 9V3h12v6', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v7H6Z']) },
  ledger: { color: '#1e3a8a', icon: actionIcon(['M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15Z', 'M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5']) },
  viewInvoices: { color: '#155e75', icon: actionIcon(['M5 2h14v20l-2-1.5L15 22l-3-1.5L9 22l-2-1.5L5 22Z', 'M9 7h6', 'M9 11h6']) },
  permissions: { color: '#5b21b6', icon: actionIcon(['M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10Z', 'M9 12l2 2 4-4']) },
  assignPlan: { color: '#7c3aed', icon: actionIcon(['m12 2 9 5-9 5-9-5 9-5Z', 'm3 12 9 5 9-5', 'm3 17 9 5 9-5']) },
  assignAll: { color: '#6d28d9', icon: actionIcon(['m12 2 9 5-9 5-9-5 9-5Z', 'm3 12 9 5 9-5', 'M12 22v-5']) },
  changePlan: { color: '#9333ea', icon: actionIcon(['M8 3 4 7l4 4', 'M4 7h16', 'm16 21 4-4-4-4', 'M20 17H4']) },
  convert: { color: '#c026d3', icon: actionIcon(['M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3', 'm5.6 5.6 2.1 2.1', 'm16.3 16.3 2.1 2.1', 'm18.4 5.6-2.1 2.1', 'm7.7 16.3-2.1 2.1']) },
  resetAuthenticator: { color: '#86198f', icon: actionIcon(['m21 2-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L19 3m-4 1 3 3']) },
  resetPassword: { color: '#a21caf', icon: actionIcon(['M12 2a5 5 0 0 1 5 5v3H7V7a5 5 0 0 1 5-5Z', 'M5 10h14v11H5Z', 'M12 15v2']) },
  // Record-changing — ambers and oranges
  edit: { color: '#d97706', icon: actionIcon(['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm15 5 4 4']) },
  rename: { color: '#a16207', icon: actionIcon(['M12.6 2.6 21.4 11.4a2 2 0 0 1 0 2.8l-7.2 7.2a2 2 0 0 1-2.8 0L2.6 12.6A2 2 0 0 1 2 11.2V4a2 2 0 0 1 2-2h7.2a2 2 0 0 1 1.4.6Z', 'M7 7h.01']) },
  return: { color: '#92400e', icon: actionIcon(['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11']) },
  transferBack: { color: '#b45309', icon: actionIcon(['M19 14 14 9l5-5', 'M14 9H3.5a5.5 5.5 0 0 0 0 11H13']) },
  reverse: { color: '#9a3412', icon: actionIcon(['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11', 'M15 14l-2 2 2 2']) },
  updateRate: { color: '#ca8a04', icon: actionIcon(['M12 2v20', 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6']) },
  closeJob: { color: '#78350f', icon: actionIcon(['M20 13V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7', 'M4 13h16v8H4Z', 'm9 17 2 2 4-4']) },
  closeSession: { color: '#7c2d12', icon: actionIcon(['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9']) },
  switchOff: { color: '#c2410c', icon: actionIcon(['M8.5 5.6a8 8 0 1 0 7 0', 'M12 2v8']) },
  lock: { color: '#713f12', icon: actionIcon(['M5 11h14v10H5Z', 'M8 11V7a4 4 0 0 1 8 0v4']) },
  unfinalise: { color: '#9a6a12', icon: actionIcon(['M5 2h14v20l-2-1.5L15 22l-3-1.5L9 22l-2-1.5L5 22Z', 'm9 9 6 6', 'm15 9-6 6']) },
  // Destructive — reds and roses
  delete: { color: '#dc2626', icon: actionIcon(['M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6']) },
  reject: { color: '#e11d48', icon: actionIcon(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'm15 9-6 6', 'm9 9 6 6']) },
  revoke: { color: '#be185d', icon: actionIcon(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'm5.6 5.6 12.8 12.8']) },
  cancelSubscription: { color: '#881337', icon: actionIcon(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M8 12h8']) },
  suspend: { color: '#ea580c', icon: actionIcon(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M10 8v8', 'M14 8v8']) },
  deactivate: { color: '#991b1b', icon: actionIcon(['M18.4 6.6a8 8 0 1 1-12.8 0', 'M12 2v8']) },
  discard: { color: '#b91c1c', icon: actionIcon(['M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'm10 11 4 4', 'm14 11-4 4']) },
  stopSharing: { color: '#9f1239', icon: actionIcon(['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'm4 4 16 16']) },
  // Constructive — greens and teals
  add: { color: '#16a34a', icon: actionIcon(['M12 5v14', 'M5 12h14']) },
  restore: { color: '#16a34a', icon: actionIcon(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5']) },
  reactivate: { color: '#059669', icon: actionIcon(['m6 4 14 8-14 8Z']) },
  activate: { color: '#047857', icon: actionIcon(['m6 4 14 8-14 8Z', 'M20 4v16']) },
  switchOn: { color: '#65a30d', icon: actionIcon(['M18.4 6.6a8 8 0 1 1-12.8 0', 'M12 2v8']) },
  unlock: { color: '#3f6212', icon: actionIcon(['M5 11h14v10H5Z', 'M8 11V7a4 4 0 0 1 7.5-2']) },
  approve: { color: '#4d7c0f', icon: actionIcon(['M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10Z', 'm9 11.5 2 2 4-4.5']) },
  deliver: { color: '#166534', icon: actionIcon(['M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z', 'm3.3 7 8.7 5 8.7-5', 'M12 22V12', 'm9 15 2 2 4-4']) },
  receive: { color: '#115e59', icon: actionIcon(['M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z', 'M12 3v9', 'm8 8 4 4 4-4']) },
  verify: { color: '#0f766e', icon: actionIcon(['M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10Z', 'm9 11.5 2 2 4-4.5', 'M12 2v20']) },
  renew: { color: '#0e7490', icon: actionIcon(['M21 12a9 9 0 1 1-3-6.7L21 8', 'M21 3v5h-5']) },
  extend: { color: '#1e40af', icon: actionIcon(['M8 2v4', 'M16 2v4', 'M3 10h18', 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z', 'M12 14v4', 'M10 16h4']) },
  post: { color: '#1d4ed8', icon: actionIcon(['m22 2-7 20-4-9-9-4Z', 'M22 2 11 13']) },
  dispatch: { color: '#3730a3', icon: actionIcon(['M5 12h14', 'm13 6 6 6-6 6']) },
  openSession: { color: '#15803d', icon: actionIcon(['M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4', 'm10 17 5-5-5-5', 'M15 12H3']) },
  startWork: { color: '#2f7d32', icon: actionIcon(['M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7Z']) },
  markReady: { color: '#558b2f', icon: actionIcon(['M20 6 9 17l-5-5', 'M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9']) },
  share: { color: '#00838f', icon: actionIcon(['M12 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', 'M6 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', 'M18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', 'm7.8 10.8 2.6-2.6', 'm7.8 13.2 8.4 4.6']) },
  importCatalogue: { color: '#00695c', icon: actionIcon(['M12 3v12', 'm7 10 5 5 5-5', 'M4 21h16']) },
  sendMessage: { color: '#0277bd', icon: actionIcon(['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z']) },
  reopen: { color: '#006064', icon: actionIcon(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'm9 12 2 2 4-4']) },
  backToWorkshop: { color: '#4e342e', icon: actionIcon(['M19 12H5', 'm11 18-6-6 6-6']) },
  // Money / messages / quiet actions
  pay: { color: '#854d0e', icon: actionIcon(['M21 12V7H5a2 2 0 0 1 0-4h14v4', 'M3 5v14a2 2 0 0 0 2 2h16v-5', 'M18 12a2 2 0 0 0 0 4h4v-4Z']) },
  markRead: { color: '#0369a1', icon: actionIcon(['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z', 'm9 12 2 2 4-4']) },
  markUnread: { color: '#7e22ce', icon: actionIcon(['M4 6h16v12H4Z', 'm4 7 8 6 8-6']) },
  dismiss: { color: '#71717a', icon: actionIcon(['M18 6 6 18', 'm6 6 12 12']) },
  markContacted: { color: '#57534e', icon: actionIcon(['M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8.1 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.5 2.9.7a2 2 0 0 1 1.6 1.9Z', 'm15 3 2 2 4-4']) },
  copy: { color: '#0891b2', icon: actionIcon(['M8 8h12v12H8Z', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2']) },
  export: { color: '#217346', icon: actionIcon(['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6', 'm9 13 6 6', 'm15 13-6 6']) },
  download: { color: '#0d9488', icon: actionIcon(['M12 3v12', 'm7 11 5 5 5-5', 'M4 21h16', 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2']) },
  startVisit: { color: '#164e63', icon: actionIcon(['M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4', 'm10 17 5-5-5-5', 'M15 12H3', 'M12 8v8M8 12h8']) },
  closeVisit: { color: '#831843', icon: actionIcon(['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9', 'm13 9 6 6M19 9l-6 6']) },
  // The two design exceptions
  confirm: { color: '#16a34a', icon: actionIcon(['M20 6 9 17l-5-5']) },
  cancel: { color: '#6b7280', icon: actionIcon(['M18 6 6 18', 'm6 6 12 12']) },
} as const;

export type ActionKey = keyof typeof ACTION_REGISTRY;

export function ActionButton({ action, onClick, disabled, children, pageKey, noSaveConfirm, noEditFocus, dialogPrimary }: {
  action: ActionKey | (string & {});
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  /** Cart line Add: not a record save — no save-confirmation pop-up. */
  noSaveConfirm?: boolean;
  /** Cart line Edit: page focuses its own field (Product), not first field. */
  noEditFocus?: boolean;
  /** The pop-up's committing button: Enter on the last field / F2 clicks it. */
  dialogPrimary?: boolean;
  // When set, the button is hidden if that action permission is not
  // granted for the page (owner, 15 Dec 2026).
  pageKey?: string;
}) {
  const myRights = useMyRights();
  const myRevoked = useMyRevokedRights();
  if (pageKey && !hasActionRight(myRights, pageKey, String(action), myRevoked)) return null;
  const entry = (ACTION_REGISTRY as Record<string, { color: string; icon: React.ReactNode }>)[action];
  if (!entry) console.warn(`ActionButton: unregistered action "${action}" — add it to ACTION_REGISTRY`);
  const color = entry?.color ?? '#6b7280';
  return (
    <button
      type="button"
      data-action={action}
      {...(noSaveConfirm ? { 'data-gv-no-save-confirm': '' } : {})}
      {...(noEditFocus ? { 'data-gv-no-edit-focus': '' } : {})}
      {...(dialogPrimary ? { 'data-gv-dialog-primary': '' } : {})}
      className={action === 'confirm' ? 'gv-action-btn gv-action-btn-confirm' : 'gv-action-btn'}
      onClick={onClick}
      disabled={disabled}
      style={{
        // @ts-expect-error CSS custom property
        '--gv-action': color,
        borderRadius: 'var(--gv-radius)',
        padding: '0.38rem 0.65rem',
        fontSize: '0.85rem',
        lineHeight: 1.2,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      {entry?.icon}
      {children}
    </button>
  );
}

// Pop-up commit buttons carry the action they commit: the key is
// inferred from the confirm label unless the caller passes one, so a
// Restore pop-up commits in Restore's colour, a Suspend pop-up in
// Suspend's, and a plain Confirm stays the solid green Confirm.
const CONFIRM_LABEL_ACTIONS: Record<string, ActionKey> = {
  Restore: 'restore', 'Confirm restore': 'restore',
  Reactivate: 'reactivate', 'Reactivate company': 'reactivate',
  'Suspend company': 'suspend', 'Delete branch': 'delete',
  Deactivate: 'deactivate', Discard: 'discard', Unfinalise: 'unfinalise',
  'Cancel company': 'cancelSubscription',
  'Confirm — post the Return': 'return', 'Confirm — cancel the job': 'return',
  'Confirm reversal': 'reverse', 'Confirm reject': 'reject',
  'Confirm issue': 'post', 'Confirm delivery': 'deliver',
  'Confirm close': 'closeJob', 'Confirm approve': 'approve',
  'Confirm reset': 'resetPassword', Verify: 'verify',
  'Stop sharing in company': 'stopSharing', 'Stop cross-company': 'stopSharing',
  'Share across companies': 'share',
  'Send “ready” message': 'sendMessage', 'Send reminder': 'sendMessage',
  'Send greeting': 'sendMessage', 'Queue summary message': 'sendMessage',
  'Reject — re-open session': 'reject', 'Close session': 'closeSession',
  'Switch on': 'switchOn', 'Switch off': 'switchOff',
  Activate: 'activate', Lock: 'lock', Unlock: 'unlock',
  'Mark ready': 'markReady', 'Start work': 'startWork',
  'Back to workshop': 'backToWorkshop', Deliver: 'deliver',
  'Confirm sign out': 'revoke', 'Confirm revoke': 'revoke',
  'Confirm dismiss': 'dismiss', 'Open session': 'openSession',
};


// Legacy icon exports (non-button uses); ActionButton renders the
// registry icon itself.
export function IconEye() { return ACTION_REGISTRY.details.icon; }
export function IconPencil() { return ACTION_REGISTRY.edit.icon; }
export function IconTrash() { return ACTION_REGISTRY.delete.icon; }
export function IconRestore() { return ACTION_REGISTRY.restore.icon; }
export function IconCheck() { return ACTION_REGISTRY.confirm.icon; }
export function IconX() { return ACTION_REGISTRY.cancel.icon; }

export function ActionStack({ children }: { children: React.ReactNode }) {
  return <div className="gv-action-stack">{children}</div>;
}

export function ToneBadge({ children, tone }: { children: React.ReactNode; tone: 'ok' | 'muted' | 'danger' }) {
  const color = tone === 'ok' ? 'var(--gv-accent)' : tone === 'danger' ? 'var(--gv-danger)' : 'var(--gv-muted)';
  return (
    <span
      style={{
        color,
        border: `1px solid ${color}`,
        borderRadius: '999rem',
        padding: '0.12rem 0.55rem',
        fontSize: '0.8rem',
        lineHeight: 1.3,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

export function DeletedBadge() {
  return <ToneBadge tone="danger">Deleted</ToneBadge>;
}

// Animated on/off switch with the state word beside it (never colour
// alone). Used where the record has an on/off status.
export function StatusSwitch({ checked, ariaLabel, onToggle, disabled, onWord = 'Active', offWord = 'Inactive' }: {
  checked: boolean;
  ariaLabel: string;
  onToggle: () => void;
  disabled?: boolean;
  onWord?: string;
  offWord?: string;
}) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={onToggle}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          width: '2.6rem',
          height: '1.4rem',
          padding: '0.15rem',
          border: 'none',
          borderRadius: '999rem',
          background: checked ? '#16a34a' : 'var(--gv-line)',
          justifyContent: checked ? 'flex-end' : 'flex-start',
          cursor: disabled ? 'default' : 'pointer',
          opacity: disabled ? 0.55 : 1,
          flexShrink: 0,
        }}
      >
        <span style={{ width: '1.1rem', height: '1.1rem', borderRadius: '50%', background: '#fff', display: 'block' }} />
      </button>
      {checked ? onWord : offWord}
    </span>
  );
}

// Shared pop-up shell (owner rules 14 + Details pop-up, 11 Dec 2026):
// centred overlay, focus trapped inside, Escape/backdrop close, focus
// returns to the invoking button, page behind does not scroll. Dialogs
// STACK: a Rule 14 confirmation opened from inside a Details pop-up
// sits on top (higher z-index), only the topmost dialog answers
// Escape/Tab, and cancelling it returns to the dialog beneath — the
// operator never loses the record they were looking at.
const dialogStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

export function useDialogShell(onClose: () => void, pickInitialFocus: (box: HTMLElement) => HTMLElement | null | undefined) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [depth, setDepth] = useState(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pickRef = useRef(pickInitialFocus);
  pickRef.current = pickInitialFocus;

  useEffect(() => {
    const id = Symbol('gv-dialog');
    dialogStack.push(id);
    setDepth(dialogStack.length - 1);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    if (savedBodyOverflow === null) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    const box = boxRef.current;
    const focusables = () =>
      box ? Array.from(box.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.getClientRects().length > 0) : [];
    if (box) {
      const initial = pickRef.current(box) ?? focusables()[0];
      if (initial) focusEditableField(initial);
    }
    const isTop = () => dialogStack[dialogStack.length - 1] === id;
    const handler = (event: KeyboardEvent) => {
      if (!isTop()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      } else if (event.key === 'Tab') {
        const items = focusables();
        if (items.length === 0) return;
        const idx = items.indexOf(document.activeElement as HTMLElement);
        // Focus outside the pop-up (backdrop click, programmatic blur)
        // must not let Tab escape to the page behind: wrap it back in.
        if (idx < 0) {
          event.preventDefault();
          items[event.shiftKey ? items.length - 1 : 0].focus();
        } else if (event.shiftKey && idx === 0) {
          event.preventDefault();
          items[items.length - 1].focus();
        } else if (!event.shiftKey && idx === items.length - 1) {
          event.preventDefault();
          items[0].focus();
        }
      }
    };
    document.addEventListener('keydown', handler, true);
    return () => {
      document.removeEventListener('keydown', handler, true);
      const at = dialogStack.indexOf(id);
      if (at >= 0) dialogStack.splice(at, 1);
      if (dialogStack.length === 0 && savedBodyOverflow !== null) {
        document.body.style.overflow = savedBodyOverflow;
        savedBodyOverflow = null;
      }
      if (previouslyFocused?.isConnected) previouslyFocused.focus?.();
    };
    // Mount-only: onClose/pickInitialFocus are read through refs so a
    // re-render never re-traps focus or loses the invoking button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { boxRef, zIndex: 1000 + depth * 10 };
}

// Confirmation pop-up (owner rule 14, 10 Dec 2026): every confirmatory
// action — Delete, Status Active/Inactive, Restore, Reject, Reverse,
// Post/Issue, Cancel — opens this centred pop-up window instead of an
// inline panel. Compact measure (owner, 1 Jan 2027, rule 63): fixed
// readable column max 30rem so a long message wraps inside the pop-up
// instead of stretching it across the screen; Details/Print pop-ups
// keep their wider measures.
export function ConfirmDialog({ title, onCancel, initialFocus, children }: {
  title: string;
  onCancel: () => void;
  /** 'confirm' for non-destructive saves (Enter confirms). Default:
   *  first field, else Cancel — safe for destructive actions. */
  initialFocus?: 'confirm';
  children: React.ReactNode;
}) {
  const { boxRef, zIndex } = useDialogShell(onCancel, (box) => {
    const items = Array.from(box.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'));
    if (initialFocus === 'confirm') {
      return box.querySelector<HTMLElement>('[data-gv-dialog-primary]:not([disabled])') ??
        items.find((el) => el.textContent?.trim() === 'Confirm') ?? items[items.length - 1];
    }
    // First EDITABLE field (owner, 16 Dec 2026): read-only/disabled/
    // hidden skipped, checkbox/select/date focused as-is — so an edit
    // form opened as a pop-up follows the same rule as a tab/page.
    return firstEditableField(box, { excludeSearch: true }) ??
      items.find((el) => el.textContent?.trim() === 'Cancel') ??
      items[0];
  });

  return (
    <div
      onClick={onCancel}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(0.75rem, 4vw, 1rem)',
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--gv-surface)',
          color: 'var(--gv-ink)',
          border: '1px solid var(--gv-line)',
          borderRadius: 'calc(var(--gv-radius) * 2)',
          boxShadow: '0 1.5rem 3rem rgba(0, 0, 0, 0.35)',
          boxSizing: 'border-box',
          width: 'min(30rem, 100%)', maxWidth: '100%',
          maxHeight: 'calc(100dvh - 2rem)',
          overflowY: 'auto',
          padding: '1rem 1.1rem 1.1rem',
          whiteSpace: 'normal',
          overflowWrap: 'anywhere',
          lineHeight: 1.45,
        }}
      >
        <h3 style={{ margin: '0 0 0.55rem', fontSize: '1.05rem', fontWeight: 600, lineHeight: 1.3 }}>{title}</h3>
        {children}
      </div>
    </div>
  );
}

// Details pop-up (owner, 11 Dec 2026): pressing Details on any record
// opens this centred window with the record's details and its relevant
// action buttons in the footer — the same set, order, colours and
// handlers as its table row (passed via `actions`, Details itself
// excluded; Close is appended). Header (record identity + status
// badge) and footer stay pinned; tall details scroll inside the body.
// Edit closes the pop-up into the form (the page's handler does that);
// confirmatory actions stack their Rule 14 pop-up on top via the
// shared shell. Close via ×, footer Close, Escape or backdrop; focus
// returns to the invoking Details button.
export function DetailsDialog({ title, badge, onClose, actions, wide, children }: {
  title: string;
  badge?: React.ReactNode;
  onClose: () => void;
  actions?: React.ReactNode;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const { boxRef, zIndex } = useDialogShell(onClose, (box) =>
    box.querySelector<HTMLElement>('[data-gv-details-close]'));

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        background: 'rgba(0, 0, 0, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={{
          background: 'var(--gv-surface)',
          color: 'var(--gv-ink)',
          border: '1px solid var(--gv-line)',
          borderRadius: 'calc(var(--gv-radius) * 2)',
          boxShadow: '0 1.5rem 3rem rgba(0, 0, 0, 0.35)',
          width: 'fit-content', minWidth: wide ? 'min(62rem, 100%)' : 'min(46rem, 100%)', maxWidth: '100%',
          maxHeight: 'calc(100dvh - 2rem)',
          display: 'flex',
          flexDirection: 'column',
          whiteSpace: 'normal',
        }}
      >
        <div style={{
          display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap',
          padding: '1rem 1.25rem 0.75rem', borderBottom: '1px solid var(--gv-line)',
        }}>
          <h3 style={{ margin: 0, fontSize: '1.1rem', overflowWrap: 'anywhere' }}>{title}</h3>
          {badge}
          <span style={{ flex: 1 }} />
          <button
            type="button"
            data-gv-details-close
            aria-label="Close details"
            onClick={onClose}
            style={{
              border: '1px solid var(--gv-line)', background: 'var(--gv-surface)',
              color: 'var(--gv-ink)', borderRadius: 'var(--gv-radius)',
              width: '2rem', height: '2rem', lineHeight: 1, cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}
          >
            {ACTION_REGISTRY.cancel.icon}
          </button>
        </div>
        <div className="gv-details-shell" style={{ overflowY: 'auto', minHeight: 0, padding: '1rem 1.25rem' }}>
          {children}
        </div>
        <div
          className="gv-dialog-actions"
          style={{ padding: '0.85rem 1.25rem 1rem', borderTop: '1px solid var(--gv-line)' }}
        >
          {actions}
          <ActionButton action="cancel" onClick={onClose}>Close</ActionButton>
        </div>
      </div>
    </div>
  );
}

// Delete confirmation in the pop-up window (rule 14): impact sentence
// with real figures, a required reason, Confirm and Cancel in the app
// colour language. Name and props unchanged from the inline era, so
// every page using it inherits the pop-up.
export function InlineDeleteConfirm({ impact, reason, onReasonChange, onConfirm, onCancel, busy, confirmLabel = 'Confirm', busyLabel = 'Deleting…', reasonLabel, reasonPlaceholder = 'Reason for deleting (required)', title }: {
  impact: React.ReactNode;
  reason: string;
  onReasonChange: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  confirmLabel?: string;
  busyLabel?: string;
  reasonLabel: string;
  reasonPlaceholder?: string;
  title?: string;
}) {
  return (
    <ConfirmDialog title={title ?? (confirmLabel === 'Confirm' ? 'Confirm delete' : confirmLabel)} onCancel={onCancel}>
      <p style={{ margin: '0 0 0.7rem', color: 'var(--gv-danger)' }}>{impact}</p>
      <input
        value={reason}
        onChange={(e) => onReasonChange(e.target.value)}
        placeholder={reasonPlaceholder}
        aria-label={reasonLabel}
        style={{ width: '100%', marginBottom: '0.9rem' }}
      />
      <div className="gv-dialog-actions">
        <ActionButton action="cancel" onClick={onCancel}>
          Cancel
        </ActionButton>
        <ActionButton action={CONFIRM_LABEL_ACTIONS[confirmLabel] ?? 'confirm'} dialogPrimary onClick={onConfirm} disabled={busy || reason.trim().length < 3}>
          {busy ? <><VaultWheel size="sm" /> {busyLabel}</> : confirmLabel}
        </ActionButton>
      </div>
    </ConfirmDialog>
  );
}

// Simple confirmation in the pop-up window (rule 14): impact sentence
// with real figures and Confirm/Cancel, no reason field. For status
// toggles, Post/Issue, Cancel, Restore and similar confirmatory
// actions. Where a reason is required, use InlineDeleteConfirm.
export function ConfirmAction({ title, impact, confirmLabel = 'Confirm', busyLabel, confirmAction, onConfirm, onCancel, busy }: {
  title: string;
  impact: React.ReactNode;
  confirmLabel?: string;
  busyLabel?: string;
  confirmAction?: ActionKey;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <ConfirmDialog title={title} onCancel={onCancel}>
      <p style={{ margin: '0 0 0.9rem' }}>{impact}</p>
      <div className="gv-dialog-actions">
        <ActionButton action="cancel" onClick={onCancel}>
          Cancel
        </ActionButton>
        <ActionButton action={confirmAction ?? CONFIRM_LABEL_ACTIONS[confirmLabel] ?? 'confirm'} dialogPrimary onClick={onConfirm} disabled={busy}>
          {busy ? <><VaultWheel size="sm" /> {busyLabel ?? 'Working…'}</> : confirmLabel}
        </ActionButton>
      </div>
    </ConfirmDialog>
  );
}

export function ShowDeletedToggle({ showDeleted, onToggle, noun = 'records' }: {
  showDeleted: boolean;
  onToggle: () => void;
  noun?: string;
}) {
  return (
    <button type="button" className="gv-btn-secondary" onClick={onToggle}>
      {showDeleted ? `Show live ${noun}` : 'Show deleted'}
    </button>
  );
}

export function ListLoading() {
  return <WaitState size="md" />;
}

export function ListEmpty({ children }: { children: React.ReactNode }) {
  return <p className="gv-muted">{children}</p>;
}

// Esc closes an open details expansion or inline confirmation.
export function useEscapeClose(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [active, onClose]);
}
