'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import { ListEmpty, ListLoading } from '@/components/record-actions';

// Platform Reports (SaaS Admin options item 6, Phase C): view-only
// platform aggregates — companies/branches/users, subscription states
// (derived per branch), MRR, revenue/dues/discounts, plan-wise table
// and 12-month growth. No tabs (view-only page); export/print on both
// tables. MRR formula is stated on the screen, as locked in the API.

interface PlanRow {
  planId: string | null; planName: string; branches: number; companies: number;
  trialing: number; active: number; grace: number; expired: number;
  suspended: number; cancelled: number; mrr: number;
}
interface GrowthRow { month: string; companiesCreated: number; revenueCollected: number }
interface Report {
  generatedAt: string;
  counts: {
    companies: number; companiesBlocked: number; companiesClosed: number;
    branches: number; users: number; usersActive: number; platformAdmins: number;
  };
  subscriptions: { trialing: number; active: number; grace: number; expired: number; suspended: number; cancelled: number };
  mrr: {
    amount: number; graceMonthlyEquivalent: number; activeBranches: number;
    graceBranches: number; unpricedBranches: number; formula: string;
  };
  money: {
    revenueCollected: number; revenueThisMonth: number; discountsGiven: number;
    pendingPaymentsCount: number; pendingPaymentsAmount: number;
    pendingDuesCount: number; pendingDuesAmount: number;
    overdueDuesCount: number; overdueDuesAmount: number;
  };
  plans: PlanRow[];
  growth: GrowthRow[];
}

const rs = (n: number) => `Rs ${n.toLocaleString('en-PK')}`;
const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

export default function PlatformReportsPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Report>('/admin/platform-reports')
      .then(setReport)
      .catch((err: any) => setError(err.message ?? String(err)));
  }, []);

  const planPager = useRecordPager(report?.plans ?? [], (p) => p.planName);
  const growthPager = useRecordPager(report?.growth ?? [], (g) => `${g.month} ${monthLabel(g.month)}`);

  return (
    <div>
      <ShortcutGuide variant="list" />
      {error && <p className="gv-error">{error}</p>}
      {!report && !error && <ListLoading />}
      {report && (
        <>
          <SummaryStrip items={[
            { label: 'Companies', value: report.counts.companies, tone: 'details' },
            { label: 'Branches', value: report.counts.branches, tone: 'open' },
            { label: 'Users', value: report.counts.users, tone: 'history' },
            { label: 'Active users', value: report.counts.usersActive, tone: 'openSession' },
            { label: 'SaaS admins', value: report.counts.platformAdmins, tone: 'permissions' },
          ]} />
          <SummaryStrip items={[
            { label: 'Active branches', value: report.subscriptions.active, tone: 'openSession' },
            { label: 'Trial branches', value: report.subscriptions.trialing, tone: 'extend' },
            { label: 'Grace branches', value: report.subscriptions.grace, tone: 'suspend' },
            { label: 'Expired branches', value: report.subscriptions.expired, tone: 'reject' },
            { label: 'Suspended / cancelled', value: report.subscriptions.suspended + report.subscriptions.cancelled, tone: 'dismiss' },
          ]} />
          <SummaryStrip items={[
            { label: 'MRR', value: rs(report.mrr.amount), tone: 'pay' },
            { label: 'Grace monthly value', value: rs(report.mrr.graceMonthlyEquivalent), tone: 'suspend' },
            { label: 'Revenue collected', value: rs(report.money.revenueCollected), tone: 'approve' },
            { label: 'Revenue this month', value: rs(report.money.revenueThisMonth), tone: 'verify' },
            { label: 'Discounts given', value: rs(report.money.discountsGiven), tone: 'edit' },
          ]} />
          <SummaryStrip items={[
            { label: `Pending dues (${report.money.pendingDuesCount})`, value: rs(report.money.pendingDuesAmount), tone: 'reject' },
            { label: `Overdue dues (${report.money.overdueDuesCount})`, value: rs(report.money.overdueDuesAmount), tone: 'delete' },
            { label: `Payments to review (${report.money.pendingPaymentsCount})`, value: rs(report.money.pendingPaymentsAmount), tone: 'history' },
            { label: 'Blocked companies', value: report.counts.companiesBlocked, tone: 'deactivate' },
            { label: 'Closed companies', value: report.counts.companiesClosed, tone: 'dismiss' },
          ]} />
          <p className="gv-muted" style={{ margin: '0.25rem 0 1rem' }}>
            {report.mrr.formula}
            {report.mrr.unpricedBranches > 0 &&
              ` ${report.mrr.unpricedBranches} active/grace branch(es) have no usable price and contribute Rs 0.`}
          </p>

          <h2 style={{ margin: '0 0 0.5rem' }}>Plan-wise</h2>
          {report.plans.length === 0 ? (
            <ListEmpty>No branch subscriptions yet.</ListEmpty>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={planPager} noun="plans" />
                </div>
                <ListExportButtons
                  title="Platform Reports — Plan-wise"
                  rows={planPager.filteredRows}
                  criteria={planPager.query ? `Search: "${planPager.query}"` : undefined}
                  columns={[
                    { header: 'Plan', value: (p) => p.planName, width: 30 },
                    { header: 'Branches', value: (p) => p.branches, kind: 'count', total: true, width: 12 },
                    { header: 'Companies', value: (p) => p.companies, kind: 'count', width: 12 },
                    { header: 'Trial', value: (p) => p.trialing, kind: 'count', total: true, width: 10 },
                    { header: 'Active', value: (p) => p.active, kind: 'count', total: true, width: 10 },
                    { header: 'Grace', value: (p) => p.grace, kind: 'count', total: true, width: 10 },
                    { header: 'Expired', value: (p) => p.expired, kind: 'count', total: true, width: 10 },
                    { header: 'MRR (Rs)', value: (p) => p.mrr, kind: 'money', total: true, width: 16 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr><th>Plan</th><th>Branches</th><th>Companies</th><th>Trial</th><th>Active</th><th>Grace</th><th>Expired</th><th>MRR</th></tr>
                  </thead>
                  <tbody>
                    {planPager.pageRows.map((p) => (
                      <tr key={p.planId ?? p.planName}>
                        <td><strong>{p.planName}</strong></td>
                        <td>{p.branches}</td><td>{p.companies}</td><td>{p.trialing}</td>
                        <td>{p.active}</td><td>{p.grace}</td><td>{p.expired}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{rs(p.mrr)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <h2 style={{ margin: '1.25rem 0 0.5rem' }}>Growth — last 12 months</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={growthPager} noun="months" />
            </div>
            <ListExportButtons
              title="Platform Reports — Growth (12 months)"
              rows={growthPager.filteredRows}
              criteria={growthPager.query ? `Search: "${growthPager.query}"` : undefined}
              columns={[
                { header: 'Month', value: (g) => monthLabel(g.month), width: 18 },
                { header: 'Companies created', value: (g) => g.companiesCreated, kind: 'count', total: true, width: 20 },
                { header: 'Revenue collected (Rs)', value: (g) => g.revenueCollected, kind: 'money', total: true, width: 24 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Month</th><th>Companies created</th><th>Revenue collected</th></tr></thead>
              <tbody>
                {growthPager.pageRows.map((g) => (
                  <tr key={g.month}>
                    <td>{monthLabel(g.month)}</td>
                    <td>{g.companiesCreated}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{rs(g.revenueCollected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
