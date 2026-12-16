'use client';
import { ShortcutGuide } from './page-shortcuts';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// SaaS Admin dashboard (dense redesign, owner 9 Dec 2026): every figure
// the page has always shown, grouped tightly — one "Platform at a
// glance" panel (Companies / Subscriptions / Money mini-stats), a
// proportional subscription health bar, a "Needs attention" action
// list, and the Recent activity table at compact density. Every figure
// comes from GET /admin/overview — nothing is hard-coded, no new
// endpoints or fields.

interface Overview {
  companies: { total: number; active: number; blocked: number; closed: number; newThisMonth: number };
  subscriptions: { trialing: number; active: number; grace: number; suspended: number; cancelled: number; expired: number; overdue: number; expiringWithin30Days: number };
  payments: {
    pendingCount: number;
    pendingAmount: string;
    verifiedThisMonth: string;
    overdueInvoices: { count: number; outstanding: string };
  };
  recentActivity: {
    id: number;
    created_at: string;
    action: string;
    entity_table: string;
    entity_id: string | null;
    company_id: string | null;
    company_name: string | null;
  }[];
}

const money = (v: string | number) => `Rs ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function MiniStat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div>
      <div className="gv-dash-stat-label">{label}</div>
      <div className="gv-dash-stat-value">{value}</div>
      {sub && <div className="gv-dash-stat-sub">{sub}</div>}
    </div>
  );
}

// Subscription health segments, in display order, coloured from the
// theme tokens (accent Active, muted Trialing/Cancelled, warn In
// grace/Suspended, danger Expired).
const HEALTH_SEGMENTS: { key: 'active' | 'trialing' | 'grace' | 'suspended' | 'cancelled' | 'expired'; label: string; color: string }[] = [
  { key: 'active', label: 'Active', color: 'var(--gv-accent)' },
  { key: 'trialing', label: 'Trialing', color: 'var(--gv-muted)' },
  { key: 'grace', label: 'In grace', color: 'var(--gv-warn)' },
  { key: 'suspended', label: 'Suspended', color: 'color-mix(in srgb, var(--gv-warn) 55%, var(--gv-surface-2))' },
  { key: 'cancelled', label: 'Cancelled', color: 'color-mix(in srgb, var(--gv-muted) 45%, var(--gv-surface-2))' },
  { key: 'expired', label: 'Expired', color: 'var(--gv-danger)' },
];

export default function AdminDashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await api<Overview>('/admin/overview'));
      setUpdatedAt(new Date());
      setError('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const healthTotal = data ? HEALTH_SEGMENTS.reduce((sum, s) => sum + data.subscriptions[s.key], 0) : 0;

  const attention = data
    ? [
        {
          label: 'Pending payments',
          figure: `${data.payments.pendingCount} · ${money(data.payments.pendingAmount)}`,
          zero: data.payments.pendingCount === 0,
          href: '/admin/payments',
          tone: 'var(--gv-warn)',
        },
        {
          label: 'Overdue invoices',
          figure: `${data.payments.overdueInvoices.count} · ${money(data.payments.overdueInvoices.outstanding)}`,
          zero: data.payments.overdueInvoices.count === 0,
          href: '/admin/payments',
          tone: 'var(--gv-danger)',
        },
        {
          label: 'Expiring within 30 days',
          figure: `${data.subscriptions.expiringWithin30Days}`,
          zero: data.subscriptions.expiringWithin30Days === 0,
          href: '/admin/companies',
          tone: 'var(--gv-warn)',
        },
        {
          label: 'Blocked companies',
          figure: `${data.companies.blocked}`,
          zero: data.companies.blocked === 0,
          href: '/admin/companies',
          tone: 'var(--gv-danger)',
        },
      ]
    : [];
  const allClear = attention.length > 0 && attention.every((row) => row.zero);

  return (
    <div>
      <ShortcutGuide variant="view" hideGuide />
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '1rem', flexWrap: 'wrap' }}>
        <span style={{ flex: 1 }} />
        {updatedAt && (
          <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
            Updated {updatedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}
          </span>
        )}
        <button type="button" className="gv-btn-secondary" onClick={() => void load()} disabled={refreshing}>
          {refreshing ? <><VaultWheel size="sm" /> Refreshing…</> : 'Refresh'}
        </button>
      </div>
      {error && <p className="gv-error">{error}</p>}
      {!data && !error && <WaitState size="md" />}
      {data && (
        <>
          <div className="gv-card" style={{ padding: '0.75rem', marginTop: '0.75rem' }}>
            <div className="gv-dash-band-title">Platform at a glance</div>
            <div className="gv-dash-groups">
              <section>
                <h4 className="gv-dash-group-title">Companies</h4>
                <div className="gv-dash-stats gv-dash-stats-2">
                  <MiniStat label="Total" value={data.companies.total} sub={`${data.companies.newThisMonth} new this month`} />
                  <MiniStat label="Active" value={data.companies.active} />
                  <MiniStat label="Blocked" value={data.companies.blocked} />
                  <MiniStat label="Closed" value={data.companies.closed} />
                </div>
              </section>
              <section>
                <h4 className="gv-dash-group-title">Subscriptions</h4>
                <div className="gv-dash-stats gv-dash-stats-3">
                  <MiniStat label="Active" value={data.subscriptions.active} />
                  <MiniStat label="Trialing" value={data.subscriptions.trialing} />
                  <MiniStat label="In grace" value={data.subscriptions.grace} />
                  <MiniStat label="Suspended" value={data.subscriptions.suspended} />
                  <MiniStat label="Cancelled" value={data.subscriptions.cancelled} />
                  <MiniStat label="Expired" value={data.subscriptions.expired} />
                  <MiniStat label="Overdue" value={data.subscriptions.overdue} />
                </div>
              </section>
              <section>
                <h4 className="gv-dash-group-title">Money</h4>
                <div className="gv-dash-stats">
                  <MiniStat label="Pending payments" value={data.payments.pendingCount} sub={`${money(data.payments.pendingAmount)} awaiting review`} />
                  <MiniStat label="Verified this month" value={money(data.payments.verifiedThisMonth)} />
                  <MiniStat label="Overdue invoices" value={data.payments.overdueInvoices.count} sub={`${money(data.payments.overdueInvoices.outstanding)} outstanding`} />
                </div>
              </section>
            </div>
          </div>

          <div className="gv-card" style={{ padding: '0.75rem', marginTop: '0.75rem' }}>
            <div className="gv-dash-band-title">Subscription health</div>
            <div className="gv-health-bar" role="img" aria-label={`Subscription health: ${HEALTH_SEGMENTS.map((s) => `${s.label} ${data.subscriptions[s.key]}`).join(', ')}`}>
              {healthTotal > 0 &&
                HEALTH_SEGMENTS.map((s) =>
                  data.subscriptions[s.key] > 0 ? (
                    <span key={s.key} style={{ flexGrow: data.subscriptions[s.key], flexBasis: 0, background: s.color }} />
                  ) : null,
                )}
            </div>
            <div className="gv-health-legend">
              {HEALTH_SEGMENTS.map((s) => (
                <span key={s.key} className="gv-health-legend-item">
                  <span className="gv-health-dot" style={{ background: s.color }} />
                  {s.label} <strong>{data.subscriptions[s.key]}</strong>
                </span>
              ))}
            </div>
          </div>

          <div className="gv-card" style={{ padding: '0.75rem', marginTop: '0.75rem' }}>
            <div className="gv-dash-band-title">Needs attention</div>
            {allClear ? (
              <p className="gv-muted" style={{ margin: 0 }}>Nothing needs attention.</p>
            ) : (
              attention.map((row) => (
                <Link
                  key={row.label}
                  href={row.href}
                  className="gv-attn-row"
                  style={row.zero ? { color: 'var(--gv-muted)' } : undefined}
                >
                  <span className="gv-health-dot" style={{ background: row.zero ? 'var(--gv-line)' : row.tone }} />
                  <span>{row.label}</span>
                  <strong>{row.figure}</strong>
                </Link>
              ))
            )}
          </div>

          <div className="gv-dash-band-title" style={{ marginTop: '1rem' }}>Recent activity</div>
          {data.recentActivity.length === 0 ? (
            <p className="gv-muted">No activity recorded yet.</p>
          ) : (
            <div className="gv-table-wrap">
              <table className="gv-table gv-table-compact">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Action</th>
                    <th>Record</th>
                    <th>Company</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentActivity.map((row) => (
                    <tr key={row.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{when(row.created_at)}</td>
                      <td><span style={{ color: 'var(--gv-muted)', fontSize: '0.85rem' }}>{row.action}</span></td>
                      <td>{row.entity_table}</td>
                      <td>{row.company_name ?? <span className="gv-muted">Platform</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
