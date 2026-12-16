'use client';
import { useId } from 'react';

/**
 * Vault wheel wait animation (owner-approved design, 16 Dec 2026):
 * golden central vault piece on a transparent background — centre hub,
 * middle ring and thin outer ring; 8 rods rotate together with the
 * wheel, pumping inward/outward in staggered rhythm through fixed
 * guide collars inside the outer ring. Moving outward disconnects a
 * rod from the centre (visible gap); inward reconnects it.
 * Sizes: sm = inline in buttons/search, md = in-place list/section
 * load, lg = page/login/print preparation.
 */
export type VaultWheelSize = 'sm' | 'md' | 'lg';

export function VaultWheel({ size = 'md', label }: { size?: VaultWheelSize; label?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gold = `gvw-gold-${uid}`;
  const rod = `gvw-rod-${uid}`;
  const rods = Array.from({ length: 8 }, (_, i) => i * 45);
  return (
    <span
      className={`gv-vault-wheel gv-vault-wheel-${size}`}
      role="status"
      aria-label={label ?? 'Loading'}
      aria-busy="true"
    >
      <svg viewBox="0 0 240 240" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id={gold} cx="38%" cy="30%">
            <stop offset="0%" stopColor="#fff3c4" />
            <stop offset="38%" stopColor="#e3c15c" />
            <stop offset="72%" stopColor="#a8842a" />
            <stop offset="100%" stopColor="#66500f" />
          </radialGradient>
          <linearGradient id={rod} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#8a6d1f" />
            <stop offset="55%" stopColor="#e8cf7a" />
            <stop offset="100%" stopColor="#66500f" />
          </linearGradient>
        </defs>
        <g className="gv-vault-wheel-spin">
          {/* Rods under the rings: inner end touches the hub at rest,
              pumping outward opens a visible gap from the centre. */}
          {rods.map((angle, i) => (
            <g key={angle} transform={`rotate(${angle} 120 120)`}>
              <g className="gv-vault-wheel-pump" style={{ animationDelay: `${i * 0.14}s` }}>
                <rect x="146" y="114.5" width="66" height="11" rx="5" fill={`url(#${rod})`} stroke="#4a3808" />
                <circle cx="216" cy="120" r="9" fill={`url(#${gold})`} stroke="#4a3808" strokeWidth="2" />
                <circle cx="150" cy="120" r="6" fill={`url(#${gold})`} stroke="#4a3808" />
              </g>
            </g>
          ))}
          {/* Middle ring between hub and outer ring. */}
          <circle cx="120" cy="120" r="54" fill="none" stroke={`url(#${gold})`} strokeWidth="9" />
          <circle cx="120" cy="120" r="59" fill="none" stroke="#4a3808" strokeWidth="2" opacity="0.55" />
          <circle cx="120" cy="120" r="49" fill="none" stroke="#4a3808" strokeWidth="2" opacity="0.45" />
          {/* Thin outer ring over the rods. */}
          <circle cx="120" cy="120" r="80" fill="none" stroke={`url(#${gold})`} strokeWidth="10" />
          <circle cx="120" cy="120" r="85" fill="none" stroke="#4a3808" strokeWidth="2" opacity="0.6" />
          <circle cx="120" cy="120" r="75" fill="none" stroke="#4a3808" strokeWidth="2" opacity="0.5" />
          {/* Fixed guide collars inside the outer ring; rods slide through. */}
          {rods.map((angle) => (
            <g key={`guide-${angle}`} transform={`rotate(${angle} 120 120)`}>
              <rect x="190" y="109" width="22" height="22" rx="5" fill={`url(#${gold})`} stroke="#4a3808" strokeWidth="2" />
              <rect x="195" y="114" width="12" height="12" rx="3" fill="#4a3808" opacity="0.55" />
            </g>
          ))}
          {/* Centre hub. */}
          <circle cx="120" cy="120" r="28" fill={`url(#${gold})`} stroke="#4a3808" strokeWidth="3" />
          <circle cx="120" cy="120" r="16" fill="none" stroke="#66500f" strokeWidth="3" />
          <circle cx="120" cy="120" r="6" fill="#4a3808" />
        </g>
      </svg>
    </span>
  );
}

/** In-place wait state: wheel centred in its area, optional short label. */
export function WaitState({ size = 'md', label }: { size?: VaultWheelSize; label?: string }) {
  return (
    <div className="gv-wait-state" role="status" aria-busy="true" aria-label={label ?? 'Loading'}>
      <VaultWheel size={size} label={label} />
      {label && <span className="gv-wait-label">{label}</span>}
    </div>
  );
}

/** Blocking wait (login/save/post): dimmed overlay, big wheel. */
export function WaitOverlay({ label }: { label?: string }) {
  return (
    <div className="gv-wait-overlay" role="status" aria-busy="true" aria-label={label ?? 'Loading'}>
      <VaultWheel size="lg" label={label} />
      {label && <span className="gv-wait-label">{label}</span>}
    </div>
  );
}
