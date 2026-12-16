'use client';
// Shared mobile/CNIC/email input (owner, 16 Dec 2026): only the
// relevant data type enters the field — digits only for mobile/CNIC
// (letters never enter, paste is cleaned, +92 normalised), no spaces
// in email. Auto-format as typed: mobile 03XX-XXXXXXX, CNIC
// XXXXX-XXXXXXX-X. Placeholder shows the format; guidance error under
// the field; save blocked with all field errors together through
// contactFieldErrors() / numericFieldErrors().
import { forwardRef, useEffect, useRef, useState } from 'react';
import {
  CONTACT_PLACEHOLDER, formatContact, validateContact, type ContactKind,
} from '@/lib/contact';

export interface ContactInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  kind: ContactKind;
  /** Field name used in error messages, e.g. "Mobile". */
  label?: string;
}

export const ContactInput = forwardRef<HTMLInputElement, ContactInputProps>(function ContactInput(
  { kind, label, value, onChange, onBlur, required, placeholder, ...rest },
  forwardedRef,
) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const [touched, setTouched] = useState(false);
  const fieldLabel = label || rest['aria-label'] ||
    (kind === 'cnic' ? 'CNIC' : kind === 'email' ? 'Email' : kind === 'phone' ? 'Phone' : 'Mobile');
  const display = formatContact(kind, String(value ?? ''));
  const error = validateContact(kind, display, { label: fieldLabel, required: Boolean(required) });
  const showError = Boolean(error) && touched;

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const show = () => setTouched(true);
    el.addEventListener('gv-contact-show', show);
    return () => el.removeEventListener('gv-contact-show', show);
  }, []);

  return (
    <>
      <input
        {...rest}
        ref={(el) => {
          innerRef.current = el;
          if (typeof forwardedRef === 'function') forwardedRef(el);
          else if (forwardedRef) (forwardedRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
        }}
        type={kind === 'email' ? 'email' : 'tel'}
        inputMode={kind === 'email' ? 'email' : 'numeric'}
        autoComplete={rest.autoComplete ??
          (kind === 'email' ? 'email' : kind === 'mobile' || kind === 'phone' ? 'tel' : 'off')}
        value={display}
        required={required}
        placeholder={placeholder ?? CONTACT_PLACEHOLDER[kind]}
        title={rest.title ?? `Format: ${CONTACT_PLACEHOLDER[kind]}`}
        aria-invalid={showError || undefined}
        data-contact-kind={kind}
        data-contact-error={error ?? undefined}
        className={`${rest.className ?? ''}${showError ? ' gv-num-invalid' : ''}`.trim() || undefined}
        onChange={(e) => {
          setTouched(true);
          // Clean + auto-format before the form sees the value, so
          // stored data is always 03XX-XXXXXXX / XXXXX-XXXXXXX-X.
          e.target.value = formatContact(kind, e.target.value);
          onChange?.(e);
        }}
        onBlur={(e) => {
          setTouched(true);
          const v = formatContact(kind, e.target.value);
          if (v !== e.target.value) { e.target.value = v; onChange?.(e); }
          onBlur?.(e);
        }}
      />
      {showError && <span className="gv-num-error" role="alert">{error}</span>}
    </>
  );
});
