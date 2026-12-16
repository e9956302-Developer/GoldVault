'use client';
// Shared numeric input (owner, 16 Dec 2026): checks every field where a
// number is expected, as typed and on save. Invalid characters (letters,
// a minus where negative is not allowed, excess decimals) never enter
// the field and the reason shows under it; out-of-range values are
// flagged and block save through numericFieldErrors() / form validity.
import { forwardRef, useEffect, useRef, useState } from 'react';
import { numericTypingError, validateNumeric, type NumericKind } from '@/lib/numeric';

export interface NumericInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  kind?: NumericKind;
  /** Field name used in error messages, e.g. "Cast weight (g)". */
  label?: string;
  minValue?: number;
  maxValue?: number;
  decimals?: number;
}

export const NumericInput = forwardRef<HTMLInputElement, NumericInputProps>(function NumericInput(
  { kind = 'decimal', label, minValue, maxValue, decimals, value, onChange, onBlur, required, min, max, ...rest },
  forwardedRef,
) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const [touched, setTouched] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  const opts = {
    kind,
    label: label || rest['aria-label'] || rest.placeholder || 'Value',
    required: Boolean(required),
    minValue: minValue ?? (min !== undefined ? Number(min) : undefined),
    maxValue: maxValue ?? (max !== undefined ? Number(max) : undefined),
    decimals,
  };
  const valueError = validateNumeric(value as string, opts);
  const error = rejected ?? valueError;
  // A rejected keystroke blocks save only if it left the field empty
  // (e.g. pasted -5); a valid current value saves normally.
  const guardError = valueError ?? (rejected && String(value ?? '').trim() === '' ? rejected : null);
  const showError = Boolean(error) && (touched || rejected !== null);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    // No setCustomValidity: it would block submit before the save guard
    // can list every invalid field together.
    const show = () => setTouched(true);
    el.addEventListener('gv-numeric-show', show);
    return () => el.removeEventListener('gv-numeric-show', show);
  }, [error]);

  const dotRejectedRef = useRef(false);
  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    const current = String(value ?? '');
    // Money is whole rupees: after a rejected decimal point, freeze
    // further digits so typing 100.50 can never silently become 10050.
    // Deleting (shorter value) unfreezes.
    if (dotRejectedRef.current) {
      if (next.length >= current.length) { setTouched(true); return; }
      dotRejectedRef.current = false;
    }
    const typingError = numericTypingError(next, opts);
    if (typingError) {
      // Never silently change the value: reject the edit, show why.
      if (typingError.includes('whole number')) dotRejectedRef.current = true;
      setRejected(typingError);
      setTouched(true);
      return;
    }
    setRejected(null);
    setTouched(true);
    // Commas are accepted and normalised before the form sees the value.
    if (next.includes(',')) e.target.value = next.replace(/,/g, '');
    onChange?.(e);
  }

  return (
    <>
      <input
        {...rest}
        ref={(el) => {
          innerRef.current = el;
          if (typeof forwardedRef === 'function') forwardedRef(el);
          else if (forwardedRef) (forwardedRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
        }}
        type="text"
        inputMode={kind === 'count' || kind === 'amount' || kind === 'signedAmount' || kind === 'rate' || kind === 'integerFactor' || kind === 'integerFactorOrZero' ? 'numeric' : 'decimal'}
        value={value}
        required={required}
        aria-invalid={showError || undefined}
        data-numeric-kind={kind}
        data-numeric-error={guardError ?? undefined}
        className={`${rest.className ?? ''}${showError ? ' gv-num-invalid' : ''}`.trim() || undefined}
        onChange={handleChange}
        onBlur={(e) => {
          setTouched(true);
          // Leading-dot decimals display normalised: .500 -> 0.500
          // (owner bug, 16 Dec 2026); trailing dot dropped.
          const v = e.target.value.trim();
          const normalized = v.startsWith('-.') ? `-0${v.slice(1)}`
            : v.startsWith('.') ? `0${v}`
            : v.endsWith('.') && v.length > 1 ? v.slice(0, -1) : v;
          if (normalized !== e.target.value) { e.target.value = normalized; onChange?.(e); }
          onBlur?.(e);
        }}
      />
      {showError && <span className="gv-num-error" role="alert">{error}</span>}
    </>
  );
});
