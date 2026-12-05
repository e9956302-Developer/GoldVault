'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

// SaaS Admin dashboard (SB4; adoption A7 composition): platform counts,
// subscription health buckets with time-based states derived server-side,
// subscription financials, and the latest platform activity. Every figure
// comes from GET /admin/overview — nothing is hard-coded.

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

const money = (v: string | number) => `Rs ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Badge({ children, tone }: { children: React.ReactNode; tone: 'ok' | 'muted' | 'danger' | 'warn' }) {
  const color =
    tone === 'ok'
      ? 'var(--gv-accent)'
      : tone === 'danger'
        ? 'var(--gv-danger)'
        : tone === 'warn'
          ? 'var(--gv-warn, #b45309)'
          : 'var(--gv-muted)';
  return (
    <span
      style={{
        color,
        border: `1px solid ${color}`,
        borderRadius: '999rem',
        padding: '0.12rem 0.55rem',
        fontSize: '0.8rem',
        lineHeight: 1.3,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

function StatCard({ title, value, sub }: { title: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="gv-card gv-module">
      <h3>{title}</h3>
      <p style={{ fontSize: '1.6rem', margin: '0.15rem 0', fontVariantNumeric: 'tabular-nums' }}>{value}</p>
      {sub && <div className="gv-muted" style={{ fontSize: '0.9rem' }}>{sub}</div>}
    </div>
  );
}

export default function AdminDashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        setData(await api<Overview>('/admin/overview'));
      } catch (err: any) {
        setError(err.message);
      }
    })();
  }, []);

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>SaaS Dashboard</h2>
      {error && <p className="gv-error">{error}</p>}
      {!data && !error && <p className="gv-muted">Loading…</p>}
      {data && (
        <>
          <h3>Companies</h3>
          <div className="gv-grid">
            <StatCard title="Total companies" value={data.companies.total} sub={`${data.companies.newThisMonth} new this month`} />
            <StatCard
              title="Active"
              value={data.companies.active}
              sub={<Badge tone="ok">active</Badge>}
            />
            <StatCard
              title="Blocked"
              value={data.companies.blocked}
              sub={<Badge tone="danger">blocked</Badge>}
            />
            <StatCard
              title="Closed"
              value={data.companies.closed}
              sub={<Badge tone="muted">closed</Badge>}
            />
          </div>

          <h3>Subscriptions</h3>
          <div className="gv-grid">
            <StatCard title="Active" value={data.subscriptions.active} sub={<Badge tone="ok">active</Badge>} />
            <StatCard title="Trialing" value={data.subscriptions.trialing} sub={<Badge tone="muted">trialing</Badge>} />
            <StatCard title="In grace" value={data.subscriptions.grace} sub={<Badge tone="warn">grace</Badge>} />
            <StatCard title="Suspended" value={data.subscriptions.suspended} sub={<Badge tone="warn">suspended</Badge>} />
            <StatCard title="Cancelled" value={data.subscriptions.cancelled} sub={<Badge tone="muted">cancelled</Badge>} />
            <StatCard title="Expired" value={data.subscriptions.expired} sub={<Badge tone="danger">expired</Badge>} />
            <StatCard title="Overdue invoices" value={data.subscriptions.overdue} sub={<Badge tone="danger">subscriptions with an overdue invoice</Badge>} />
            <StatCard
              title="Expiring within 30 days"
              value={data.subscriptions.expiringWithin30Days}
              sub={
                data.subscriptions.expiringWithin30Days > 0 ? (
                  <Badge tone="warn">follow up for renewal</Badge>
                ) : (
                  <span>No renewals due soon</span>
                )
              }
            />
          </div>

          <h3>Payments &amp; invoices</h3>
          <div className="gv-grid">
            <StatCard
              title="Pending payments"
              value={data.payments.pendingCount}
              sub={`${money(data.payments.pendingAmount)} awaiting review`}
            />
            <StatCard title="Verified this month" value={money(data.payments.verifiedThisMonth)} sub="Excluding reversals" />
            <StatCard
              title="Overdue invoices"
              value={data.payments.overdueInvoices.count}
              sub={`${money(data.payments.overdueInvoices.outstanding)} outstanding`}
            />
          </div>

          <h3>Recent activity</h3>
          {data.recentActivity.length === 0 ? (
            <p className="gv-muted">No activity recorded yet.</p>
          ) : (
            <div className="gv-table-wrap">
            <table className="gv-table">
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
                    <td><Badge tone="muted">{row.action}</Badge></td>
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
