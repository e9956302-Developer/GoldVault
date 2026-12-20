'use client';
import { useEffect, useId, useRef, useState } from 'react';

export interface CompanyOption { id: string; name: string }

/**
 * Searchable company picker: type to filter, Arrow Up/Down browse
 * (wrapping), Enter selects the highlighted company, Esc closes and
 * restores the selected value, Tab selects and moves on — the same
 * keyboard flow as SearchSelect (owner, 20 Dec 2026).
 */
export function CompanyPicker({ label, value, options, onChange, allLabel }: {
  label: string;
  value: string;
  options: CompanyOption[];
  onChange: (id: string) => void;
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const listId = `company-picker-${uid}`;
  const selectedLabel = value === '' ? (allLabel ?? '') : (options.find((o) => o.id === value)?.name ?? '');
  const shown = query ?? selectedLabel;
  const q = (query ?? '').trim().toLowerCase();
  const matches = options.filter((o) => o.name.toLowerCase().includes(q));
  // Entries include the optional "All companies" row (id '') first.
  const entries: CompanyOption[] = [
    ...(allLabel && (q === '' || allLabel.toLowerCase().includes(q)) ? [{ id: '', name: allLabel }] : []),
    ...matches,
  ];

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) { setOpen(false); setQuery(null); }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-idx="${highlight}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    setQuery(null);
  }
  function openList() {
    setOpen(true);
    const at = entries.findIndex((o) => o.id === value);
    setHighlight(at >= 0 ? at : 0);
  }

  return (
    <div className="gv-field" ref={boxRef} style={{ position: 'relative', marginBottom: 0, minWidth: 'min(18rem, 100%)' }}>
      <label>{label}</label>
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && entries[highlight] ? `${listId}-${highlight}` : undefined}
        aria-autocomplete="list"
        aria-label={label}
        autoComplete="off"
        value={shown}
        placeholder={allLabel ?? 'Select a company'}
        onFocus={(e) => { openList(); e.currentTarget.select(); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setHighlight(0); }}
        onBlur={() => { setOpen(false); setQuery(null); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const d = e.key === 'ArrowDown' ? 1 : -1;
            if (entries.length === 0) { setOpen(true); return; }
            if (!open) {
              const at = entries.findIndex((o) => o.id === value);
              setOpen(true);
              setHighlight(at >= 0 ? (at + d + entries.length) % entries.length : (d > 0 ? 0 : entries.length - 1));
              return;
            }
            setHighlight((h) => (h + d + entries.length) % entries.length);
          } else if ((e.key === 'Home' || e.key === 'End') && open && entries.length > 0) {
            e.preventDefault();
            setHighlight(e.key === 'Home' ? 0 : entries.length - 1);
          } else if (e.key === 'Enter') {
            if (open) {
              e.preventDefault(); e.stopPropagation();
              const opt = entries[highlight];
              if (opt) pick(opt.id);
            }
            // Closed: Enter falls through to the form Enter chain.
          } else if (e.key === 'Escape') {
            if (open) {
              e.preventDefault(); e.stopPropagation();
              setOpen(false); setQuery(null);
            }
          } else if (e.key === 'Tab') {
            if (open && entries[highlight]) pick(entries[highlight].id);
          }
        }}
      />
      {open && (
        <div
          ref={listRef} id={listId} role="listbox"
          aria-label={label}
          style={{
            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
            background: 'var(--gv-surface)', border: '1px solid var(--gv-line)',
            borderRadius: 'var(--gv-radius)', maxHeight: '14rem', overflowY: 'auto',
            boxShadow: '0 0.75rem 1.5rem rgba(0, 0, 0, 0.18)',
          }}
        >
          {entries.map((o, i) => (
            <button key={o.id || '__all'} type="button" tabIndex={-1} role="option" id={`${listId}-${i}`} data-idx={i}
              aria-selected={o.id === value}
              onMouseDown={(e) => { e.preventDefault(); pick(o.id); }}
              onMouseEnter={() => setHighlight(i)}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: i === highlight ? 'var(--gv-accent-soft)' : 'none', border: 'none', padding: '0.5rem 0.7rem', cursor: 'pointer', color: 'inherit' }}>
              {o.name}
            </button>
          ))}
          {entries.length === 0 && <p className="gv-muted" style={{ margin: 0, padding: '0.5rem 0.7rem' }}>No companies match.</p>}
        </div>
      )}
    </div>
  );
}
