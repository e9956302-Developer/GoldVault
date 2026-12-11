'use client';
import { useEffect, useRef, useState } from 'react';

export interface CompanyOption { id: string; name: string }

/** Searchable company picker: type to filter, click (or Enter) to pick. */
export function CompanyPicker({ label, value, options, onChange, allLabel }: {
  label: string;
  value: string;
  options: CompanyOption[];
  onChange: (id: string) => void;
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const selectedLabel = value === '' ? (allLabel ?? '') : (options.find((o) => o.id === value)?.name ?? '');
  const shown = query ?? selectedLabel;
  const matches = options.filter((o) => o.name.toLowerCase().includes((query ?? '').trim().toLowerCase()));

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) { setOpen(false); setQuery(null); }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    setQuery(null);
  }

  return (
    <div className="gv-field" ref={boxRef} style={{ position: 'relative', marginBottom: 0, minWidth: 'min(18rem, 100%)' }}>
      <label>{label}</label>
      <input
        role="combobox"
        aria-expanded={open}
        aria-label={label}
        value={shown}
        placeholder={allLabel ?? 'Select a company'}
        onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { setOpen(false); setQuery(null); }
          if (e.key === 'Enter' && query !== null) {
            e.preventDefault();
            if (allLabel && query.trim() === '') pick('');
            else if (matches.length > 0) pick(matches[0].id);
          }
        }}
      />
      {open && (
        <div
          role="listbox"
          aria-label={label}
          style={{
            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
            background: 'var(--gv-surface)', border: '1px solid var(--gv-line)',
            borderRadius: 'var(--gv-radius)', maxHeight: '14rem', overflowY: 'auto',
            boxShadow: '0 0.75rem 1.5rem rgba(0, 0, 0, 0.18)',
          }}
        >
          {allLabel && (
            <button type="button" role="option" aria-selected={value === ''} onClick={() => pick('')}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '0.5rem 0.7rem', cursor: 'pointer', color: 'inherit' }}>
              {allLabel}
            </button>
          )}
          {matches.map((o) => (
            <button key={o.id} type="button" role="option" aria-selected={value === o.id} onClick={() => pick(o.id)}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '0.5rem 0.7rem', cursor: 'pointer', color: 'inherit' }}>
              {o.name}
            </button>
          ))}
          {matches.length === 0 && <p className="gv-muted" style={{ margin: 0, padding: '0.5rem 0.7rem' }}>No companies match.</p>}
        </div>
      )}
    </div>
  );
}
