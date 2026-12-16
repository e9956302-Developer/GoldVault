'use client';
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { VaultWheel } from './vault-wheel';

// Live international gold & silver rates for the public landing page.
// Prices come from the public /market endpoints (USD per troy ounce) and are
// converted client-side into the visitor's chosen currency and unit.
// Polls rates every 60 seconds; history is refetched when the range changes.
// Renders as a compact rates card by default; "Details" expands the full
// band (controls + interactive chart) below it.

interface Rates {
  goldUsdOz: number;
  silverUsdOz: number;
  usdPkr: number | null;
  goldChangePct: number | null;
  silverChangePct: number | null;
  updatedAt: string;
  source: string;
}

interface HistoryPoint {
  t: number;
  p: number;
}

interface History {
  range: string;
  gold: HistoryPoint[];
  silver: HistoryPoint[];
}

type Currency = 'PKR' | 'USD';
type Unit = 'gram' | 'tola' | 'ounce';
type Range = 'hourly' | 'daily' | 'weekly' | 'monthly';
type Metal = 'gold' | 'silver';

const OZ_GRAMS = 31.1034768;
const TOLA_GRAMS = 11.664;
const UNIT_FACTOR: Record<Unit, number> = {
  gram: 1 / OZ_GRAMS,
  tola: TOLA_GRAMS / OZ_GRAMS,
  ounce: 1,
};
const UNIT_LABEL: Record<Unit, string> = { gram: 'gram', tola: 'tola', ounce: 'ounce' };
const CURRENCY_SYMBOL: Record<Currency, string> = { PKR: 'Rs', USD: '$' };

const mono: CSSProperties = { fontFamily: 'var(--gv-font-mono)', fontVariantNumeric: 'tabular-nums' };
const mutedSmall: CSSProperties = { color: 'var(--gv-muted)', fontSize: '0.82rem' };
const srOnly: CSSProperties = {
  position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px',
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
};
const plainButton: CSSProperties = {
  padding: '0.4rem 0.9rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
  background: 'var(--gv-surface)', color: 'inherit', cursor: 'pointer', fontSize: '0.88rem',
};

function fmtPrice(v: number): string {
  const dp = v >= 10000 ? 0 : 2;
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }).format(v);
}

function Seg<T extends string>({
  label,
  options,
  value,
  onChange,
  disabledValues,
  disabledTitle,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabledValues?: T[];
  disabledTitle?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        display: 'inline-flex', border: '1px solid var(--gv-line)',
        borderRadius: 'var(--gv-radius)', overflow: 'hidden', background: 'var(--gv-surface)',
      }}
    >
      {options.map((o, i) => {
        const active = value === o.value;
        const disabled = disabledValues?.includes(o.value) ?? false;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            title={disabled ? disabledTitle : undefined}
            onClick={() => onChange(o.value)}
            style={{
              padding: '0.35rem 0.7rem', border: 0, cursor: disabled ? 'not-allowed' : 'pointer',
              borderLeft: i > 0 ? '1px solid var(--gv-line)' : undefined,
              background: active ? 'var(--gv-accent-soft)' : 'transparent',
              color: active ? 'var(--gv-accent-strong)' : 'inherit',
              fontWeight: active ? 600 : 400, fontSize: '0.88rem',
              opacity: disabled ? 0.5 : 1,
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function ChangeChip({ pct }: { pct: number | null }) {
  if (pct == null) return null;
  const up = pct >= 0;
  return (
    <span className={`gv-badge ${up ? 'gv-badge-ok' : 'gv-badge-danger'}`} title={up ? 'Up' : 'Down'}>
      <span aria-hidden="true">{up ? '▲' : '▼'}</span> {up ? '+' : '−'}
      {Math.abs(pct).toFixed(2)}%<span style={srOnly}>{up ? 'up' : 'down'}</span>
    </span>
  );
}

function PriceCard({
  name,
  price,
  changePct,
  caption,
}: {
  name: string;
  price: string;
  changePct: number | null;
  caption: string;
}) {
  return (
    <div className="gv-card" style={{ flex: '1 1 12rem', minWidth: 'min(12rem, 100%)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 600 }}>{name}</span>
        <ChangeChip pct={changePct} />
      </div>
      <div style={{ ...mono, fontSize: '1.6rem', marginTop: '0.4rem' }}>
        {price}
      </div>
      <div style={mutedSmall}>{caption}</div>
    </div>
  );
}

function CompactRow({
  name,
  price,
  changePct,
  caption,
}: {
  name: string;
  price: string;
  changePct: number | null;
  caption: string;
}) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <span style={{ fontWeight: 600 }}>{name}</span>
        <ChangeChip pct={changePct} />
      </div>
      <div style={{ ...mono, fontSize: '1.6rem', marginTop: '0.25rem' }}>
        {price}
      </div>
      <div style={mutedSmall}>{caption}</div>
    </div>
  );
}

const CHART_W = 600;
const CHART_H = 180;
const CHART_PAD = 8;

function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return '';
  const r = (n: number) => Math.round(n * 10) / 10;
  let d = `M ${r(pts[0].x)} ${r(pts[0].y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${r(c1x)} ${r(c1y)}, ${r(c2x)} ${r(c2y)}, ${r(p2.x)} ${r(p2.y)}`;
  }
  return d;
}

function timeLabel(t: number, range: Range): string {
  const d = new Date(t);
  if (range === 'hourly') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function tooltipTime(t: number, range: Range): string {
  const d = new Date(t);
  if (range === 'hourly') {
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const date = d.toLocaleDateString([], { day: 'numeric', month: 'short' });
    return `${time}, ${date}`;
  }
  if (range === 'monthly') return d.toLocaleDateString([], { month: 'short', year: 'numeric' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

// Line + area for one series. Mounting (keyed by metal + range in the parent)
// plays the draw-in animation once; later `d` changes (currency/unit toggles)
// just update the geometry with the animation already complete.
function AnimatedSeries({
  linePath,
  areaPath,
  gradientId,
}: {
  linePath: string;
  areaPath: string;
  gradientId: string;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <>
      <path
        d={areaPath}
        fill={`url(#${gradientId})`}
        style={{ opacity: shown ? 1 : 0, transition: 'opacity 900ms ease' }}
      />
      <path
        d={linePath}
        pathLength={1}
        fill="none"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        style={{
          stroke: 'var(--gv-accent-strong)',
          strokeDasharray: 1,
          strokeDashoffset: shown ? 0 : 1,
          transition: 'stroke-dashoffset 900ms ease',
        }}
      />
    </>
  );
}

function useMarketRatesState() {
  const [rates, setRates] = useState<Rates | null>(null);
  const [ratesFailed, setRatesFailed] = useState(false);
  const [history, setHistory] = useState<History | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [currency, setCurrency] = useState<Currency>('PKR');
  const [unit, setUnit] = useState<Unit>('gram');
  const [range, setRange] = useState<Range>('daily');
  const [metal, setMetal] = useState<Metal>('gold');
  const [expanded, setExpanded] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = `gv-market-fill-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const expandedRef = useRef<HTMLDivElement>(null);
  const chartWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await api<Rates>('/market/rates', { auth: false });
        if (alive) {
          setRates(r);
          setRatesFailed(false);
        }
      } catch {
        if (alive) setRatesFailed(true);
      }
    };
    load();
    const id = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    api<History>(`/market/history?range=${range}`, { auth: false })
      .then((h) => {
        if (alive) {
          setHistory(h);
          setHistoryFailed(false);
        }
      })
      .catch(() => {
        if (alive) {
          setHistory(null);
          setHistoryFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [range]);

  useEffect(() => {
    setHover(null);
  }, [metal, range]);

  // Without a USD/PKR rate the PKR view cannot be computed — fall back to USD.
  const pkrUnavailable = rates != null && rates.usdPkr == null;
  const effCurrency: Currency = pkrUnavailable ? 'USD' : currency;
  const fx = effCurrency === 'PKR' ? rates?.usdPkr ?? 1 : 1;
  const convert = (usdOz: number) => usdOz * fx * UNIT_FACTOR[unit];
  const symbol = CURRENCY_SYMBOL[effCurrency];
  const caption = `per ${UNIT_LABEL[unit]} · ${effCurrency}`;

  const series = (history?.[metal] ?? []).map((pt) => ({ t: pt.t, v: convert(pt.p) }));
  const values = series.map((pt) => pt.v);
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 0;
  const span = max - min || 1;
  const tMin = series.length ? series[0].t : 0;
  const tSpan = series.length ? series[series.length - 1].t - tMin || 1 : 1;
  const points = series.map((pt) => ({
    x: ((pt.t - tMin) / tSpan) * CHART_W,
    y: CHART_H - CHART_PAD - ((pt.v - min) / span) * (CHART_H - CHART_PAD * 2),
  }));
  const linePath = smoothPath(points);
  const areaPath = points.length
    ? `${linePath} L ${CHART_W} ${CHART_H} L 0 ${CHART_H} Z`
    : '';

  const metalName = metal === 'gold' ? 'Gold' : 'Silver';
  const latestUsdOz = rates ? (metal === 'gold' ? rates.goldUsdOz : rates.silverUsdOz) : null;
  const chartLabel =
    latestUsdOz != null
      ? `${metalName} price chart, ${range} range. Latest price ${symbol} ${fmtPrice(convert(latestUsdOz))} ${caption}.`
      : `${metalName} price chart, ${range} range.`;

  const hoverPoint = hover != null ? points[hover] : undefined;
  const hoverDatum = hover != null ? series[hover] : undefined;
  const hoverFlip = hoverPoint != null && hoverPoint.x / CHART_W > 0.62;

  const api_ = {
    rates, ratesFailed, historyFailed, series, min, max, symbol, caption, convert,
    effCurrency, setCurrency, unit, setUnit, range, setRange, metal, setMetal,
    expanded, setExpanded, setHover, linePath, areaPath, gradientId, chartLabel,
    hoverPoint, hoverDatum, hoverFlip, chartWrapRef, pkrUnavailable,
  };

  const onChartPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = chartWrapRef.current;
    if (!el || points.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * CHART_W;
    let best = 0;
    let bestDist = Infinity;
    points.forEach((pt, i) => {
      const dist = Math.abs(pt.x - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    setHover(best);
  };

  return { ...api_, onChartPointerMove };
}

const MarketCtx = createContext<ReturnType<typeof useMarketRatesState> | null>(null);

export function MarketRatesProvider({ children }: { children: ReactNode }) {
  const value = useMarketRatesState();
  return <MarketCtx.Provider value={value}>{children}</MarketCtx.Provider>;
}

function useMarket() {
  const ctx = useContext(MarketCtx);
  if (!ctx) throw new Error('MarketRates components must sit inside MarketRatesProvider');
  return ctx;
}

export function MarketRatesCard() {
  const { rates, ratesFailed, symbol, caption, convert, expanded, setExpanded } = useMarket();
  return (
    <section aria-label="Live international gold and silver rates">
      {/* Compact card — the default view: rates only, plus Details. */}
      <div className="gv-card" style={{ width: '100%' }}>
        {!rates && !ratesFailed && (
          <p style={{ ...mutedSmall, margin: 0 }} role="status">
            Loading live rates…
          </p>
        )}
        {!rates && ratesFailed && (
          <p style={{ ...mutedSmall, margin: 0 }} role="status">
            Live rates are temporarily unavailable.
          </p>
        )}
        {rates && (
          <>
            <p style={{ ...mutedSmall, margin: '0 0 0.6rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <span className="gv-live-dot" aria-hidden="true" />
              Live
            </p>
            <CompactRow
              name="Gold"
              price={`${symbol} ${fmtPrice(convert(rates.goldUsdOz))}`}
              changePct={rates.goldChangePct}
              caption={caption}
            />
            <div style={{ borderTop: '1px solid var(--gv-line)', margin: '0.8rem 0' }} />
            <CompactRow
              name="Silver"
              price={`${symbol} ${fmtPrice(convert(rates.silverUsdOz))}`}
              changePct={rates.silverChangePct}
              caption={caption}
            />
          </>
        )}
        {(rates || ratesFailed) && !expanded && (
          <button
            type="button"
            style={{ ...plainButton, marginTop: '0.9rem', background: 'var(--gv-accent-soft)', color: 'var(--gv-accent-strong)', fontWeight: 600 }}
            onClick={() => setExpanded(true)}
          >
            Details
          </button>
        )}
      </div>
    </section>
  );
}

export function MarketRatesDetails() {
  const {
    rates, ratesFailed, historyFailed, series, min, max, symbol, caption, convert,
    effCurrency, setCurrency, unit, setUnit, range, setRange, metal, setMetal,
    expanded, setExpanded, linePath, areaPath, gradientId, chartLabel,
    hoverPoint, hoverDatum, hoverFlip, chartWrapRef, pkrUnavailable, onChartPointerMove, setHover,
  } = useMarket();
  const selfRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (expanded) {
      selfRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [expanded]);

  if (!expanded) return null;
  return (
    <section id="rates-details" aria-label="Live international gold and silver rates — details">
      {/* Expanded band — controls, price cards and the interactive chart. */}
        <div ref={selfRef}>
          <div className="gv-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <span className={rates && !ratesFailed ? 'gv-live-dot' : 'gv-live-dot'} style={rates ? undefined : { background: 'var(--gv-muted)' }} aria-hidden="true" />
                Live international rates
              </h2>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <Seg<Currency>
                  label="Currency"
                  options={[
                    { value: 'PKR', label: 'PKR' },
                    { value: 'USD', label: 'USD' },
                  ]}
                  value={effCurrency}
                  onChange={setCurrency}
                  disabledValues={pkrUnavailable ? ['PKR'] : undefined}
                  disabledTitle="USD/PKR rate unavailable — showing USD"
                />
                <Seg<Unit>
                  label="Unit"
                  options={[
                    { value: 'gram', label: 'Gram' },
                    { value: 'tola', label: 'Tola' },
                    { value: 'ounce', label: 'Ounce' },
                  ]}
                  value={unit}
                  onChange={setUnit}
                />
                <button type="button" style={plainButton} onClick={() => setExpanded(false)}>
                  Hide details
                </button>
              </div>
            </div>

            {!rates && !ratesFailed && (
              <p style={{ ...mutedSmall, margin: '1rem 0 0' }} role="status">
                Loading live rates…
              </p>
            )}
            {!rates && ratesFailed && (
              <p style={{ ...mutedSmall, margin: '1rem 0 0' }} role="status">
                Live rates are temporarily unavailable.
              </p>
            )}

            {rates && (
              <>
                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '1rem', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', flex: '0 1 15rem', minWidth: 'min(15rem, 100%)' }}>
                    <PriceCard
                      name="Gold"
                      price={`${symbol} ${fmtPrice(convert(rates.goldUsdOz))}`}
                      changePct={rates.goldChangePct}
                      caption={caption}
                    />
                    <PriceCard
                      name="Silver"
                      price={`${symbol} ${fmtPrice(convert(rates.silverUsdOz))}`}
                      changePct={rates.silverChangePct}
                      caption={caption}
                    />
                  </div>

                  <div style={{ flex: '1 1 22rem', minWidth: 'min(22rem, 100%)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <Seg<Metal>
                        label="Chart metal"
                        options={[
                          { value: 'gold', label: 'Gold' },
                          { value: 'silver', label: 'Silver' },
                        ]}
                        value={metal}
                        onChange={setMetal}
                      />
                      <Seg<Range>
                        label="Chart range"
                        options={[
                          { value: 'hourly', label: 'Hourly' },
                          { value: 'daily', label: 'Daily' },
                          { value: 'weekly', label: 'Weekly' },
                          { value: 'monthly', label: 'Monthly' },
                        ]}
                        value={range}
                        onChange={setRange}
                      />
                    </div>

                    {series.length >= 2 ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.6rem' }}>
                          <span style={mutedSmall}>
                            High <span style={mono}>{symbol} {fmtPrice(max)}</span>
                          </span>
                          <span style={mutedSmall}>
                            Low <span style={mono}>{symbol} {fmtPrice(min)}</span>
                          </span>
                        </div>
                        <div
                          ref={chartWrapRef}
                          style={{ position: 'relative', marginTop: '0.25rem', touchAction: 'pan-y' }}
                          onPointerMove={onChartPointerMove}
                          onPointerLeave={() => setHover(null)}
                        >
                          <svg
                            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                            style={{ width: '100%', height: 'auto', display: 'block' }}
                            role="img"
                            aria-label={chartLabel}
                            preserveAspectRatio="none"
                          >
                            <defs>
                              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" style={{ stopColor: 'var(--gv-accent)', stopOpacity: 0.35 }} />
                                <stop offset="100%" style={{ stopColor: 'var(--gv-accent)', stopOpacity: 0.02 }} />
                              </linearGradient>
                            </defs>
                            <AnimatedSeries
                              key={`${metal}-${range}`}
                              linePath={linePath}
                              areaPath={areaPath}
                              gradientId={gradientId}
                            />
                            {hoverPoint && (
                              <>
                                <line
                                  x1={hoverPoint.x}
                                  x2={hoverPoint.x}
                                  y1={0}
                                  y2={CHART_H}
                                  strokeWidth="1"
                                  strokeDasharray="3 3"
                                  vectorEffect="non-scaling-stroke"
                                  style={{ stroke: 'var(--gv-muted)' }}
                                />
                                <circle
                                  cx={hoverPoint.x}
                                  cy={hoverPoint.y}
                                  r="4"
                                  strokeWidth="1.5"
                                  style={{ fill: 'var(--gv-accent-strong)', stroke: 'var(--gv-surface)' }}
                                />
                              </>
                            )}
                          </svg>
                          {hoverPoint && hoverDatum && (
                            <div
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                left: `${(hoverPoint.x / CHART_W) * 100}%`,
                                top: `${(hoverPoint.y / CHART_H) * 100}%`,
                                transform: hoverFlip
                                  ? 'translate(calc(-100% - 0.6rem), -50%)'
                                  : 'translate(0.6rem, -50%)',
                                pointerEvents: 'none',
                                background: 'var(--gv-surface)',
                                border: '1px solid var(--gv-line)',
                                borderRadius: 'var(--gv-radius)',
                                padding: '0.4rem 0.6rem',
                                whiteSpace: 'nowrap',
                                zIndex: 2,
                              }}
                            >
                              <div style={mutedSmall}>{tooltipTime(hoverDatum.t, range)}</div>
                              <div style={{ ...mono, fontWeight: 600 }}>
                                {symbol} {fmtPrice(hoverDatum.v)}
                              </div>
                              <div style={mutedSmall}>{caption}</div>
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={mutedSmall}>{timeLabel(series[0].t, range)}</span>
                          <span style={mutedSmall}>{timeLabel(series[series.length - 1].t, range)}</span>
                        </div>
                      </>
                    ) : (
                      <p style={{ ...mutedSmall, margin: '1rem 0 0' }} role="status">
                        {historyFailed ? 'Chart data is temporarily unavailable.' : <><VaultWheel size="sm" /> Collecting data…</>}
                      </p>
                    )}
                  </div>
                </div>

                <p style={{ ...mutedSmall, margin: '0.9rem 0 0' }}>
                  Updated{' '}
                  {new Date(rates.updatedAt).toLocaleString([], {
                    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                  })}{' '}
                  · {rates.source}
                </p>
              </>
            )}
          </div>
        </div>
    </section>
  );
}

export default function MarketRates() {
  return (
    <MarketRatesProvider>
      <MarketRatesCard />
      <MarketRatesDetails />
    </MarketRatesProvider>
  );
}
