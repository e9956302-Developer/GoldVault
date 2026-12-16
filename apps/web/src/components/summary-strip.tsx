'use client';

// Summary strip (owner, 11 Dec 2026 — plan
// goldvault-existing-tab-summary-plan.md): the small mini-dashboard at
// the top of every Existing tab. One row of compact stat cards
// (muted label + strong figure), same position and design in all
// three panels; each page passes its own 3–5 figures. Clean-forms
// rule: labels and figures only, no explanatory prose. A card with
// onClick is a filter shortcut (button semantics, aria-pressed shows
// the applied filter); a card without one is a plain figure. Tone is
// an ACTION_REGISTRY key (record-actions.tsx) or a hex colour; no
// tone means the theme accent. Loading shows a quiet placeholder in
// place of every figure — never a wrong number.
import { ACTION_REGISTRY, type ActionKey } from './record-actions';
import { VaultWheel } from './vault-wheel';

export interface SummaryItem {
  label: string;
  value: string | number;
  /** ACTION_REGISTRY key (e.g. 'suspend') or a hex colour ('#ea580c'). */
  tone?: ActionKey | (string & {});
  /** Present = the card is a filter shortcut button. */
  onClick?: () => void;
  /** This card's filter is currently applied (ring + aria-pressed). */
  active?: boolean;
}

export interface SummaryStripProps {
  items: SummaryItem[];
  /** Figures not ready yet: labels show, values are placeholders. */
  loading?: boolean;
}

function toneColor(tone: SummaryItem['tone']): string | undefined {
  if (!tone) return undefined;
  if (tone.startsWith('#')) return tone;
  const entry = (ACTION_REGISTRY as Record<string, { color: string }>)[tone];
  if (!entry) console.warn(`SummaryStrip: unregistered tone "${tone}" — use an ACTION_REGISTRY key or a hex colour`);
  return entry?.color;
}

export function SummaryStrip({ items, loading }: SummaryStripProps) {
  if (items.length === 0) return null;
  return (
    <div className="gv-summary-strip" role="group" aria-label="Summary" aria-busy={loading || undefined}>
      {items.map((item, i) => {
        const color = toneColor(item.tone);
        const style = color
          ? ({ '--gv-summary': color } as React.CSSProperties)
          : undefined;
        const figure = loading ? (
          <VaultWheel size="sm" />
        ) : (
          <span className="gv-summary-value">
            {typeof item.value === 'number' ? item.value.toLocaleString('en-PK') : item.value}
          </span>
        );
        const body = (
          <>
            <span className="gv-summary-label">{item.label}</span>
            {figure}
          </>
        );
        return item.onClick ? (
          <button
            key={`${item.label}-${i}`}
            type="button"
            className={`gv-summary-card gv-summary-card-btn${item.active ? ' is-active' : ''}`}
            style={style}
            onClick={item.onClick}
            aria-pressed={!!item.active}
          >
            {body}
          </button>
        ) : (
          <div
            key={`${item.label}-${i}`}
            className={`gv-summary-card${item.active ? ' is-active' : ''}`}
            style={style}
          >
            {body}
          </div>
        );
      })}
    </div>
  );
}
