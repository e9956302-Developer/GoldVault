'use client';

// ModuleAccessSwitch (owner, 9 Dec 2026): the one shared animated
// Included / Not included switch for plan module access in the SaaS
// Admin Plans form, and — rendered disabled — in the Plan Details view.
// A real button with role="switch"; the state word is always visible so
// state never rests on colour or knob position alone. The component
// holds no data logic: checked / disabled / onToggle come from the
// caller. 'mixed' is the group switch's Partial state.

export type ModuleSwitchState = boolean | 'mixed';

export function ModuleAccessSwitch({
  label,
  checked,
  disabled,
  hideWord,
  onToggle,
}: {
  label: string;
  checked: ModuleSwitchState;
  disabled?: boolean;
  hideWord?: boolean;
  onToggle?: () => void;
}) {
  const word = checked === 'mixed' ? 'Partial' : checked ? 'Included' : 'Not included';
  const stateClass = checked === 'mixed' ? ' mixed' : checked ? ' on' : '';
  return (
    <span className="gv-mod-switch-wrap">
      <button
        type="button"
        role="switch"
        aria-checked={checked === 'mixed' ? 'mixed' : checked}
        aria-label={hideWord ? `${label}: ${word}` : label}
        aria-disabled={disabled || undefined}
        disabled={disabled}
        className={`gv-mod-switch${stateClass}`}
        onClick={(event) => { event.stopPropagation(); onToggle?.(); }}
      >
        <span className="gv-mod-track">
          <span className="gv-mod-knob" />
        </span>
      </button>
      {!hideWord && (
        <span className="gv-mod-word" aria-hidden="true">
          {word}
        </span>
      )}
    </span>
  );
}
