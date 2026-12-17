'use client';

/**
 * The one shared shortcut strip (REQ-139) — the exact markup and classes of
 * the Gold Cast page's strip (gv-gc-strip), so every page prints its active
 * keys identically, in one line directly under the title. Pages pass only
 * the keys active in the current view; a key that does nothing in the view
 * is never printed.
 */
export interface StripKey {
  kbd: string;
  label: string;
}

export function ShortcutStrip({ keys, separator = ' — ', bold = false }: {
  keys: StripKey[];
  separator?: string;
  bold?: boolean;
}) {
  if (keys.length === 0) return null;
  return (
    <p className={bold ? 'gv-gc-strip gv-gc-strip-bold' : 'gv-gc-strip'}>
      {keys.map((k, i) => (
        <span key={k.kbd}>
          {i > 0 && separator}
          <kbd>{k.kbd}</kbd> {k.label}
        </span>
      ))}
    </p>
  );
}

/** The standard Create-view key list for transaction pages. The Enter
 *  wording defaults to the line-entry form; header-only pages pass
 *  enterLabel 'Next field'. Pass escLabel: null where Esc does nothing in
 *  the view — a key that does nothing is never printed (REQ-139 Part 3). */
export function entryStripKeys(opts: { f8Label: string; f9Label?: string; f10Label?: string; escLabel?: string | null; enterLabel?: string; saveLabel?: string }): StripKey[] {
  const keys: StripKey[] = [
    { kbd: 'Enter', label: opts.enterLabel ?? 'Next field · on the last line field, adds the line' },
    { kbd: 'F2', label: opts.saveLabel ?? 'Save Transaction' },
    { kbd: 'F8', label: opts.f8Label },
  ];
  if (opts.f9Label) keys.push({ kbd: 'F9', label: opts.f9Label });
  if (opts.f10Label) keys.push({ kbd: 'F10', label: opts.f10Label });
  if (opts.escLabel !== null) keys.push({ kbd: 'Esc', label: opts.escLabel ?? 'Clear line' });
  return keys;
}

/** The shortened list for History/list views: F8 to Search, Esc clears it. */
export function listStripKeys(): StripKey[] {
  return [
    { kbd: 'F8', label: 'Search' },
    { kbd: 'Esc', label: 'Clear search' },
  ];
}

/** The master list-view list: F8 Search · F2 Save (in the open form) · Esc Close / Clear. */
export function masterStripKeys(): StripKey[] {
  return [
    { kbd: 'F8', label: 'Search' },
    { kbd: 'F2', label: 'Save (in the open form)' },
    { kbd: 'Esc', label: 'Close / Clear' },
  ];
}
