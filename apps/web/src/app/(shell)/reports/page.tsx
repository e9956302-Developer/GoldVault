'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import {
  type BalanceRow, type StockResult, type CashResult, type DailyResult, type TemplateRow,
  fmtGold, fmtRs, fmtPair, today, monthStart,
  useReportMessages, ReportMessages,
} from './shared';
import { WaitState } from '@/components/vault-wheel';
import { preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';

// Reports overview (owner, 15 Dec 2026 — plan
// goldvault-report-pages-plan.md, D2): /reports is a dashboard of
// headline figures, one card per granted report, linking to its own
// page under Insights. Figures come from the same report endpoints
// as the detail pages (first branch where a report is branch-scoped);
// a figure that cannot be loaded shows '—', never an invented number.
// The old deep link /reports?party=<id> forwards to Party Ledger.

interface Headlines {
  balances?: BalanceRow[];
  stock?: StockResult;
  cash?: CashResult;
  daily?: DailyResult;
  registers?: any[];
  templates?: TemplateRow[];
  parties?: { id: string }[];
}

export default function ReportsOverviewPage() {
  const pages = useCompanyPages();
  const router = useRouter();
  const { error, notice, fail } = useReportMessages();
  const [h, setH] = useState<Headlines>({});

  useEffect(() => {
    const party = new URLSearchParams(window.location.search).get('party');
    if (party) router.replace(`/reports/party-ledger?party=${encodeURIComponent(party)}`);
  }, [router]);

  useEffect(() => {
    if (!pages.ready) return;
    let alive = true;
    const put = (patch: Headlines) => { if (alive) setH((prev) => ({ ...prev, ...patch })); };
    (async () => {
      let branchId = '';
      try {
        const profile = await api<{ branches: { id: string }[] }>('/company/profile');
        // Single-branch employee: headline figures are the own branch's.
        const me = await api<MeBranchInfo>('/auth/me').catch(() => null);
        branchId = preferredBranchId(me, profile.branches);
      } catch (err: any) { fail(err); }
      const jobs: Promise<void>[] = [];
      if (sectionVisible(pages, 'reports.party_balances')) {
        jobs.push(api<BalanceRow[]>('/reports/party-balances').then((balances) => put({ balances })).catch(() => {}));
      }
      if (branchId && sectionVisible(pages, 'reports.stock_report')) {
        jobs.push(api<StockResult>(`/reports/stock?branchId=${branchId}`).then((stock) => put({ stock })).catch(() => {}));
      }
      if (branchId && sectionVisible(pages, 'reports.cash_in_hand')) {
        jobs.push(api<CashResult>(`/reports/cash-in-hand?branchId=${branchId}`).then((cash) => put({ cash })).catch(() => {}));
      }
      if (branchId && sectionVisible(pages, 'reports.daily_summary')) {
        jobs.push(api<DailyResult>(`/reports/daily?branchId=${branchId}&date=${today()}`).then((daily) => put({ daily })).catch(() => {}));
      }
      if (sectionVisible(pages, 'reports.registers')) {
        jobs.push(api<any[]>(`/reports/old-gold-register?from=${monthStart()}&to=${today()}`).then((registers) => put({ registers })).catch(() => {}));
      }
      if (sectionVisible(pages, 'reports.party_ledger')) {
        jobs.push(api<{ id: string }[]>('/parties?picker=1&limit=200').then((parties) => put({ parties })).catch(() => {}));
      }
      if (sectionVisible(pages, 'reports.print_templates')) {
        jobs.push(api<TemplateRow[]>('/print/templates').then((templates) => put({ templates })).catch(() => {}));
      }
      await Promise.all(jobs);
    })();
    return () => { alive = false; };
  }, [pages, fail]);

  if (!pages.ready) return <WaitState size="md" />;

  const balances = h.balances ?? [];
  const receivable = balances.reduce(
    (a, r) => ({ gold: a.gold + Math.max(0, Number(r.gold_balance)), cash: a.cash + Math.max(0, Number(r.amount_balance)) }),
    { gold: 0, cash: 0 },
  );
  const payable = balances.reduce(
    (a, r) => ({ gold: a.gold + Math.min(0, Number(r.gold_balance)), cash: a.cash + Math.min(0, Number(r.amount_balance)) }),
    { gold: 0, cash: 0 },
  );
  const stockWeight = (h.stock?.stock ?? []).reduce((a, r) => a + Number(r.weight), 0);
  const transitQty = (h.stock?.inTransit ?? []).reduce((a, r) => a + Number(r.qty), 0);
  const documents = (h.daily?.families ?? []).reduce((a, f) => a + Number(f.n), 0);

  const cards: { key: string; href: string; title: string; lines: [string, string][] }[] = [];
  if (sectionVisible(pages, 'reports.party_balances')) cards.push({
    key: 'party_balances', href: '/reports/party-balances', title: 'Party Balances',
    lines: [
      ['Total Receivable', h.balances ? fmtPair(receivable.gold, receivable.cash) : '—'],
      ['Total Payable', h.balances ? fmtPair(Math.abs(payable.gold), Math.abs(payable.cash)) : '—'],
      ['Parties with balance', h.balances ? String(balances.filter((r) => Number(r.gold_balance) !== 0 || Number(r.amount_balance) !== 0).length) : '—'],
    ],
  });
  if (sectionVisible(pages, 'reports.party_ledger')) cards.push({
    key: 'party_ledger', href: '/reports/party-ledger', title: 'Party Ledger',
    lines: [['Parties', h.parties ? (h.parties.length >= 200 ? '200+' : String(h.parties.length)) : '—']],
  });
  if (sectionVisible(pages, 'reports.stock_report')) cards.push({
    key: 'stock_report', href: '/reports/stock', title: 'Stock Report',
    lines: [
      ['Gold weight in stock', h.stock ? `${fmtGold(stockWeight)} g` : '—'],
      ['Products with stock', h.stock ? String(h.stock.stock.filter((r) => Number(r.qty) !== 0 || Number(r.weight) !== 0).length) : '—'],
      ['In transit (qty)', h.stock ? String(transitQty) : '—'],
    ],
  });
  if (sectionVisible(pages, 'reports.cash_in_hand')) cards.push({
    key: 'cash_in_hand', href: '/reports/cash-in-hand', title: 'Cash in Hand',
    lines: [
      ['Total cash (all counters)', h.cash ? `Rs ${fmtRs(h.cash.totals.expectedCash)}` : '—'],
      ['Total gold', h.cash ? `${fmtGold(h.cash.totals.expectedGold)} g` : '—'],
      ['Counters open', h.cash ? String(h.cash.counters.length) : '—'],
    ],
  });
  if (sectionVisible(pages, 'reports.daily_summary')) cards.push({
    key: 'daily_summary', href: '/reports/daily-summary', title: 'Daily Summary',
    lines: [
      ['Documents today', h.daily ? String(documents) : '—'],
      ['Families', h.daily ? String(h.daily.families.length) : '—'],
    ],
  });
  if (sectionVisible(pages, 'reports.registers')) cards.push({
    key: 'registers', href: '/reports/registers', title: 'Registers',
    lines: [
      ['Old gold purchases this month', h.registers ? String(h.registers.length) : '—'],
      ['Total', h.registers ? `Rs ${fmtRs(h.registers.reduce((a, r) => a + Number(r.total_amount ?? 0), 0))}` : '—'],
    ],
  });
  if (sectionVisible(pages, 'reports.print_templates')) cards.push({
    key: 'print_templates', href: '/reports/print-templates', title: 'Print Templates',
    lines: [
      ['Templates total', h.templates ? String(h.templates.length) : '—'],
      ['Company templates', h.templates ? String(h.templates.filter((t) => t.company_id !== null).length) : '—'],
      ['Platform samples', h.templates ? String(h.templates.filter((t) => t.company_id === null).length) : '—'],
    ],
  });

  return (
    <div>
      <ReportMessages error={error} notice={notice} />
      {cards.length === 0 && <p className="gv-muted">Access not granted.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0.75rem' }}>
        {cards.map((card) => (
          <Link
            key={card.key}
            href={card.href}
            className="gv-card"
            style={{ padding: '0.75rem 1rem', display: 'block', color: 'inherit', textDecoration: 'none' }}
          >
            <h3 style={{ margin: '0 0 0.5rem' }}>{card.title}</h3>
            {card.lines.map(([label, value]) => (
              <p key={label} style={{ margin: '0.25rem 0', display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
                <span className="gv-muted">{label}</span>
                <strong>{value}</strong>
              </p>
            ))}
          </Link>
        ))}
      </div>
    </div>
  );
}
