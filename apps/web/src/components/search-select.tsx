'use client';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { VaultWheel } from './vault-wheel';

export interface SearchSelectOption { id: string; label: string; searchText?: string }

/**
 * Reusable type-to-search dropdown (owner, 16 Dec 2026): typing filters
 * matches below, Arrow Up/Down browse (wrapping), Enter selects and
 * closes, Enter again falls through to the form Enter chain (next
 * field), Esc closes and restores the selected value, Tab selects the
 * highlighted match and moves on. Unselected typed text is reported
 * via onInvalidChange so the form can block saving.
 */
export function SearchSelect({ value, options, onChange, onInvalidChange, placeholder, ariaLabel, allowClear = true, disabled = false, emptyText = 'No match found', loading = false }: {
  value: string;
  options: SearchSelectOption[];
  onChange: (id: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  placeholder?: string;
  ariaLabel?: string;
  allowClear?: boolean;
  disabled?: boolean;
  emptyText?: string;
  /** Options still loading: small vault wheel row in the list. */
  loading?: boolean;
}) {
  const selected = options.find((o) => o.id === value) ?? null;
  const [text, setText] = useState(selected?.label ?? '');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const listId = `search-select-${uid}`;

  // Keep the field text in step when the value/options change outside
  // typing (edit load, form reset, options arriving after mount).
  const typingRef = useRef(false);
  useEffect(() => {
    if (!typingRef.current) setText(selected?.label ?? '');
  }, [selected?.label]);

  const invalid = text.trim() !== '' && text !== (selected?.label ?? '');
  useEffect(() => { onInvalidChange?.(invalid); }, [invalid, onInvalidChange]);

  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q || text === selected?.label) return options;
    return options.filter((o) => `${o.label} ${o.searchText ?? ''}`.toLowerCase().includes(q));
  }, [options, text, selected?.label]);

  useEffect(() => { setHighlight(0); }, [text]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${highlight}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  function choose(opt: SearchSelectOption) {
    typingRef.current = false;
    onChange(opt.id);
    setText(opt.label);
    setOpen(false);
  }
  function clear() {
    typingRef.current = false;
    onChange('');
    setText('');
    setOpen(false);
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      if (matches.length === 0) { setOpen(true); return; }
      if (!open) {
        // Reopening with an arrow browses from the selected value.
        const at = matches.findIndex((o) => o.id === value);
        setOpen(true);
        setHighlight(at >= 0 ? (at + d + matches.length) % matches.length : (d > 0 ? 0 : matches.length - 1));
        return;
      }
      setHighlight((h) => (h + d + matches.length) % matches.length);
    } else if ((e.key === 'Home' || e.key === 'End') && open && matches.length > 0) {
      e.preventDefault();
      setHighlight(e.key === 'Home' ? 0 : matches.length - 1);
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault(); e.stopPropagation();
        const opt = matches[highlight];
        if (opt) choose(opt);
      } else if (invalid) {
        // Unselected text: reopen instead of moving to the next field.
        e.preventDefault(); e.stopPropagation();
        setOpen(true);
      }
      // Closed + valid: let the form Enter chain move to next field.
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault(); e.stopPropagation();
        typingRef.current = false;
        setText(selected?.label ?? '');
        setOpen(false);
      }
      // Closed: page Esc (clear/cancel) applies.
    } else if (e.key === 'Tab') {
      if (open && matches[highlight]) choose(matches[highlight]);
    }
  }

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <input
        ref={inputRef}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && matches[highlight] ? `${listId}-${highlight}` : undefined}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          typingRef.current = true;
          setText(e.target.value);
          setOpen(true);
          if (e.target.value.trim() === '') onChange('');
        }}
        onFocus={() => { if (!disabled) { setOpen(true); setHighlight(Math.max(0, matches.findIndex((o) => o.id === value))); } }}
        onBlur={() => {
          setOpen(false);
          typingRef.current = false;
          // Filter use (no invalid tracking): never leave unselected
          // typed text showing as if it were the chosen value. Form
          // use keeps it, flagged invalid, so saving stays blocked.
          if (!onInvalidChange) setText(selected?.label ?? '');
        }}
        onKeyDown={onKeyDown}
        style={{ width: '100%', paddingRight: allowClear && text ? '1.8rem' : undefined }}
      />
      {allowClear && !disabled && text && (
        <button
          type="button" tabIndex={-1} aria-label="Clear"
          onMouseDown={(e) => { e.preventDefault(); clear(); }}
          style={{
            position: 'absolute', right: '0.3rem', top: '50%', transform: 'translateY(-50%)',
            border: 0, background: 'transparent', color: 'var(--gv-muted)', cursor: 'pointer',
            fontSize: '1rem', lineHeight: 1, padding: '0.2rem 0.35rem',
          }}
        >×</button>
      )}
      {open && (
        <div
          ref={listRef} id={listId} role="listbox"
          style={{
            position: 'absolute', left: 0, right: 0, top: 'calc(100% + 0.2rem)', zIndex: 40,
            maxHeight: '14rem', overflowY: 'auto', background: 'var(--gv-surface)',
            border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
            boxShadow: '0 0.5rem 1.25rem rgba(0,0,0,0.16)',
          }}
        >
          {loading && (
            <div role="status" aria-busy="true" style={{ padding: '0.55rem 0.7rem', color: 'var(--gv-muted)', display: 'flex', alignItems: 'center' }}>
              <VaultWheel size="sm" /> Loading…
            </div>
          )}
          {!loading && matches.length === 0 && (
            <div style={{ padding: '0.55rem 0.7rem', color: 'var(--gv-muted)' }}>{emptyText}</div>
          )}
          {matches.map((o, i) => (
            <div
              key={o.id} id={`${listId}-${i}`} data-idx={i} role="option"
              aria-selected={o.id === value}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}
              onMouseEnter={() => setHighlight(i)}
              style={{
                padding: '0.55rem 0.7rem', cursor: 'pointer', whiteSpace: 'nowrap',
                overflow: 'hidden', textOverflow: 'ellipsis',
                background: i === highlight ? 'var(--gv-accent-soft)' : 'transparent',
                color: 'var(--gv-ink)',
              }}
            >{o.label}</div>
          ))}
        </div>
      )}
    </div>
  );
}
