'use client';
// Locked/auto-filled field (owner, 20 Dec 2026): no standing helper
// text — a warning appears only when the user tries to override it.
import { useState } from 'react';

export function LockedInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const [warn, setWarn] = useState(false);
  const attempt = () => setWarn(true);
  return (
    <>
      <input
        {...props}
        readOnly
        aria-readonly="true"
        onKeyDown={(e) => {
          props.onKeyDown?.(e);
          if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') attempt();
        }}
        onPaste={(e) => { props.onPaste?.(e); attempt(); }}
        onCut={(e) => { props.onCut?.(e); attempt(); }}
        onBlur={(e) => { setWarn(false); props.onBlur?.(e); }}
      />
      {warn && <span className="gv-num-error" role="alert">Locked — cannot be changed.</span>}
    </>
  );
}
