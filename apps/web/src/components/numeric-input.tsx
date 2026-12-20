'use client';
// Shared numeric input (owner, 16 Dec 2026): checks every field where a
// number is expected, as typed and on save. Invalid characters (letters,
// a minus where negative is not allowed, excess decimals) never enter
// the field and the reason shows under it; out-of-range values are
// flagged and block save through numericFieldErrors() / form validity.
import { forwardRef, useEffect, useRef, useState } from 'react';
import { normalizeWholeValue, numericTypingError, validateNumeric, type NumericKind } from '@/lib/numeric';

export interface NumericInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  kind?: NumericKind;
  /** Field name used in error messages, e.g. "Cast weight (g)". */
  label?: string;
  minValue?: number;
  maxValue?: number;
  decimals?: number;
}

export const NumericInput = forwardRef<HTMLInputElement, NumericInputProps>(function NumericInput(
  { kind = 'decimal', label, minValue, maxValue, decimals, value, onChange, onBlur, onFocus, onKeyDown, onPaste, onCut, readOnly, required, min, max, ...rest },
  forwardedRef,
) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const dotRejectedRef = useRef(false);
  const [touched, setTouched] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  const [lockedWarn, setLockedWarn] = useState(false);
  const opts = {
    kind,
    label: label || rest['aria-label'] || rest.placeholder || 'Value',
    required: Boolean(required),
    minValue: minValue ?? (min !== undefined ? Number(min) : undefined),
    maxValue: maxValue ?? (max !== undefined ? Number(max) : undefined),
    decimals,
  };
  const valueError = validateNumeric(value as string, opts);
  // A whole value loaded formatted ("33500.00" branch rate, "33,500")
  // displays canonical ("33500") — no false whole-number error, and
  // the operator sees the rate they actually have.
  const displayValue = normalizeWholeValue(value as string, opts) ?? value;
  const error = rejected ?? valueError;
  // A rejected keystroke blocks save only if it left the field empty
  // (e.g. pasted -5); a valid current value saves normally.
  const guardError = valueError ?? (rejected && String(value ?? '').trim() === '' ? rejected : null);
  const showError = Boolean(error) && (touched || rejected !== null);

  // Stale-error rule (owner, 16 Dec 2026): a field message must not
  // outlive its cause. The rejected-keystroke message clears when the
  // operator moves away (onBlur below) and when the value is set from
  // outside this field (form reset, cart edit, rate prefill) — it must
  // never sit under a field whose current value is fine, nor appear
  // because another field changed. A genuine value error is derived
  // from the current value on every render, so it clears itself the
  // moment the value becomes valid.
  const focusedRef = useRef(false);
  const lastEmittedRef = useRef<string | null>(null);
  const prevValueRef = useRef(String(value ?? ''));
  useEffect(() => {
    const cur = String(value ?? '');
    if (cur === prevValueRef.current) return;
    const external = cur !== lastEmittedRef.current;
    prevValueRef.current = cur;
    if (!external) return;
    setRejected(null);
    dotRejectedRef.current = false;
    // A reset/edit load while the operator is elsewhere is a fresh
    // field: do not shout a required/range error before interaction
    // (the save guard still blocks and reveals it on save).
    if (!focusedRef.current) setTouched(false);
  }, [value]);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    // No setCustomValidity: it would block submit before the save guard
    // can list every invalid field together.
    const show = () => setTouched(true);
    el.addEventListener('gv-numeric-show', show);
    return () => el.removeEventListener('gv-numeric-show', show);
  }, [error]);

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
    // Paste/autofill of a formatted whole value ("33,500.00") enters
    // canonical; a real fraction ("33500.50") still rejects below.
    const wholePaste = normalizeWholeValue(next, opts);
    if (wholePaste !== null && wholePaste !== next) {
      setRejected(null);
      dotRejectedRef.current = false;
      setTouched(true);
      e.target.value = wholePaste;
      lastEmittedRef.current = wholePaste;
      onChange?.(e);
      return;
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
    lastEmittedRef.current = e.target.value;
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
        value={displayValue}
        readOnly={readOnly}
        aria-readonly={readOnly || undefined}
        required={required}
        aria-invalid={showError || undefined}
        data-numeric-kind={kind}
        data-numeric-error={guardError ?? undefined}
        className={`${rest.className ?? ''}${showError ? ' gv-num-invalid' : ''}`.trim() || undefined}
        onChange={handleChange}
        onKeyDown={(e) => { onKeyDown?.(e); if (readOnly && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) setLockedWarn(true); }}
        onPaste={(e) => { onPaste?.(e); if (readOnly) setLockedWarn(true); }}
        onCut={(e) => { onCut?.(e); if (readOnly) setLockedWarn(true); }}
        onFocus={(e) => { focusedRef.current = true; onFocus?.(e); }}
        onBlur={(e) => {
          focusedRef.current = false;
          setLockedWarn(false);
          // Moving away resolves a rejected-keystroke message: the
          // value in the field is what counts now. A genuine value
          // error (range/required) still shows via touched.
          setRejected(null);
          dotRejectedRef.current = false;
          setTouched(true);
          // Leading-dot decimals display normalised: .500 -> 0.500
          // (owner bug, 16 Dec 2026); trailing dot dropped.
          const v = e.target.value.trim();
          const normalized = normalizeWholeValue(String(value ?? ''), opts)
            ?? (v.startsWith('-.') ? `-0${v.slice(1)}`
            : v.startsWith('.') ? `0${v}`
            : v.endsWith('.') && v.length > 1 ? v.slice(0, -1) : v);
          if (normalized !== String(value ?? '')) { e.target.value = normalized; lastEmittedRef.current = normalized; onChange?.(e); }
          onBlur?.(e);
        }}
      />
      {showError && <span className="gv-num-error" role="alert">{error}</span>}
      {lockedWarn && <span className="gv-num-error" role="alert">Locked — cannot be changed.</span>}
    </>
  );
});
