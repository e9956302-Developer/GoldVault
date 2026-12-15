'use client';
import { ShortcutGuide } from './page-shortcuts';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

// Company dashboard (adoption A8, v1): per-branch daily position from the
// existing branch dashboard endpoint — sales, purchases, cash in hand, and
// the overdue work queues — with a branch switcher. Aggregates across all
// branches arrive with the reporting wave; figures here are per branch.

interface Branch { id: string; name: string; code: string }
interface Dash {
  branchId: string; date: string;
  sales: any; purchases: any; cashInHand: any;
  overdueRepairs: number; overdueWorkshop: number; overdueMelting: number;
  partiesWithBalances: number; occasionsToday: number;
}

function fmt(v: any): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') return v.toLocaleString();
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.length === 0 ? '—' : v.map(fmt).join(' · ');
  // compact object: "count × Rs amount" style summaries when the keys exist
  const parts: string[] = [];
  if (v.count !== undefined) parts.push(`${Number(v.count).toLocaleString()} docs`);
  if (v.amount !== undefined) parts.push(`Rs ${Number(v.amount).toLocaleString()}`);
  if (v.gold !== undefined) parts.push(`${Number(v.gold).toLocaleString()} g`);
  if (v.total !== undefined) parts.push(`Rs ${Number(v.total).toLocaleString()}`);
  return parts.length > 0 ? parts.join(' · ') : JSON.stringify(v);
}

export default function CompanyDashboardPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [dash, setDash] = useState<Dash | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        if (profile.branches[0]) setBranchId(profile.branches[0].id);
      } catch (err: any) { setError(err.message); }
    })();
  }, []);

  const [dashDenied, setDashDenied] = useState(false);
  const load = useCallback(async () => {
    if (!branchId) return;
    try {
      setDash(await api<Dash>(`/dashboard/branch?branchId=${branchId}`));
      setDashDenied(false);
    } catch (err: any) {
      if ((err.message ?? '').includes('not assigned')) setDashDenied(true);
      else setError(err.message);
    }
  }, [branchId]);

  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <ShortcutGuide variant="view" />
      {error && <p className="gv-error">{error}</p>}
      <div className="gv-field" style={{ maxWidth: '20rem' }}>
        <label>Branch</label>
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
        </select>
      </div>
      {dashDenied && <p className="gv-muted">The company dashboard is not assigned to your account.</p>}
      {!dash && !dashDenied && <p className="gv-muted">Loading…</p>}
      {dash && (
        <>
          <p className="gv-muted">Position for {dash.date}</p>
          <div className="gv-grid">
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Sales today</h4>
              <p style={{ fontSize: '1.25rem', margin: 0 }}>{fmt(dash.sales)}</p>
            </div>
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Purchases today</h4>
              <p style={{ fontSize: '1.25rem', margin: 0 }}>{fmt(dash.purchases)}</p>
            </div>
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Cash in hand</h4>
              <p style={{ fontSize: '1.25rem', margin: 0 }}>{fmt(dash.cashInHand)}</p>
            </div>
            <div className="gv-card" style={{ padding: '1rem' }}>
              <h4 style={{ marginTop: 0 }}>Needs attention</h4>
              <p style={{ margin: '0.25rem 0' }}>Overdue repairs: <strong>{dash.overdueRepairs}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Overdue workshop jobs: <strong>{dash.overdueWorkshop}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Overdue melting jobs: <strong>{dash.overdueMelting}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Parties with balances: <strong>{dash.partiesWithBalances}</strong></p>
              <p style={{ margin: '0.25rem 0' }}>Occasions today: <strong>{dash.occasionsToday}</strong></p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
