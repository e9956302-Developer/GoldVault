'use client';

// Record actions (owner pattern, 10 Dec 2026 — Existing Plans is the
// reference): the shared anatomy of every "Existing" panel, extracted
// from the Subscription Plans page in Batch 0 of the Existing-panels
// rollout so no page re-implements it. One colour language app-wide —
// Details blue, Edit amber, Delete red, Restore/Confirm green, Cancel
// neutral — inline SVG icons plus text labels, never emoji. The
// vertical stack itself is the shared table CSS (last-cell buttons);
// ActionStack wraps grouped buttons such as an inline confirmation.
import { useEffect } from 'react';

export const ACTION_COLORS = {
  details: '#2563eb',
  edit: '#d97706',
  delete: '#dc2626',
  restore: '#16a34a',
  confirm: '#16a34a',
  cancel: '#6b7280',
  // Page-specific actions join the same language: constructive/forward
  // actions green (Approve, Convert, Receive, Deliver), record-changing
  // actions amber (Return, Reverse), destructive actions red (Reject,
  // Revoke), neutral actions grey (Print, Mark contacted, Dismiss).
  positive: '#16a34a',
  modify: '#d97706',
  destructive: '#dc2626',
  neutral: '#6b7280',
} as const;

export function IconEye() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function IconPencil() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

export function IconTrash() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

export function IconRestore() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

export function IconCheck() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function IconX() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

export function ActionButton({ color, onClick, disabled, children }: {
  color: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        alignItems: 'center',
        gap: '0.35rem',
        background: color,
        color: '#fff',
        border: 'none',
        borderRadius: 'var(--gv-radius)',
        padding: '0.38rem 0.65rem',
        fontSize: '0.85rem',
        lineHeight: 1.2,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </button>
  );
}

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

// Delete is never a modal: the action cell itself becomes the
// confirmation — impact sentence with real figures, a required reason,
// Confirm above Cancel in the stack.
export function InlineDeleteConfirm({ impact, reason, onReasonChange, onConfirm, onCancel, busy, confirmLabel = 'Confirm', busyLabel = 'Deleting…', reasonLabel, reasonPlaceholder = 'Reason for deleting (required)' }: {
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
}) {
  return (
    <div style={{ minWidth: 'min(16rem, 70vw)', maxWidth: '22rem', whiteSpace: 'normal' }}>
      <p style={{ margin: '0 0 0.45rem', color: 'var(--gv-danger)' }}>{impact}</p>
      <input
        value={reason}
        onChange={(e) => onReasonChange(e.target.value)}
        placeholder={reasonPlaceholder}
        aria-label={reasonLabel}
        style={{ width: '100%', marginBottom: '0.45rem' }}
      />
      <ActionStack>
        <ActionButton color={ACTION_COLORS.confirm} onClick={onConfirm} disabled={busy || reason.trim().length < 3}>
          {busy ? busyLabel : confirmLabel}
        </ActionButton>
        <ActionButton color={ACTION_COLORS.cancel} onClick={onCancel}>
          Cancel
        </ActionButton>
      </ActionStack>
    </div>
  );
}

// Full-width details expansion row. The shell contains its content
// (build-standards Rule 12): inline-size containment keeps the details
// content out of the table's intrinsic sizing, so opening Details can
// never widen the table or the page — content wraps inside the cell.
export function DetailsRow({ colSpan, children }: { colSpan: number; children: React.ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <div className="gv-details-shell">{children}</div>
      </td>
    </tr>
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
  return <p className="gv-muted">Loading…</p>;
}

export function ListEmpty({ children }: { children: React.ReactNode }) {
  return <p className="gv-muted">{children}</p>;
}

// Esc closes an open details expansion or inline confirmation.
export function useEscapeClose(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [active, onClose]);
}
