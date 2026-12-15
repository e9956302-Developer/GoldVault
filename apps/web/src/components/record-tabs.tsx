'use client';

// RecordTabs (owner rule, 10 Dec 2026): every record page in every panel
// (SaaS Admin, Company Admin, Employee) carries two tabs —
// "Create New <thing>" and "Existing <things>" — instead of stacking the
// form above the list. One shared component so the look, keyboard
// behaviour and labels are identical everywhere. The page owns the tab
// state: master/admin pages open on Existing, transaction pages on
// Create; Edit switches to the first tab (relabelled "Edit <thing>") and
// saving or cancelling returns to Existing.
import { useRef } from 'react';

export type RecordTabKey = 'create' | 'existing';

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
  const createRef = useRef<HTMLButtonElement>(null);
  const existingRef = useRef<HTMLButtonElement>(null);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next: RecordTabKey = active === 'create' ? 'existing' : 'create';
    onChange(next);
    (next === 'create' ? createRef : existingRef).current?.focus();
  }

  return (
    <div className="gv-record-tabs" role="tablist" data-gv-record-tabs data-gv-active-tab={active} onKeyDown={onKeyDown}>
      <button
        ref={createRef}
        type="button"
        role="tab"
        data-gv-tab="create"
        aria-selected={active === 'create'}
        tabIndex={active === 'create' ? 0 : -1}
        className={`gv-record-tab${active === 'create' ? ' is-active' : ''}`}
        onClick={() => onChange('create')}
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
        onClick={() => onChange('existing')}
      >
        {existingLabel}
      </button>
    </div>
  );
}
