'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, DetailsDialog, ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';

// Audit/Login Activity (SaaS Admin options item 7, Phase C): one
// view-only feed of sign-in attempts (success / failed / lockout)
// plus SaaS Admin actions from the audit log. The older Login Logs
// page stays for now; this page supersets it (see lane report).
// Device/browser is the stored user agent or named device label —
// a browser cannot provide a MAC address and none is shown.

type ActivityType = 'login_success' | 'login_failed' | 'lockout' | 'admin_action';

interface ActivityItem {
  id: string; occurredAt: string; type: ActivityType;
  actorName: string | null; actorEmail: string | null;
  companyId: string | null; companyName: string | null;
  ipAddress: string | null; device: string | null; summary: string;
}
interface ActivityResponse {
  items: ActivityItem[];
  counts: Record<ActivityType, number>;
  limit: number; capped: boolean;
}

const TYPE_LABEL: Record<ActivityType, string> = {
  login_success: 'Signed in',
  login_failed: 'Sign-in failed',
  lockout: 'Lockout',
  admin_action: 'Admin action',
};
const inputStyle: React.CSSProperties = { width: '100%' };

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function typeBadge(type: ActivityType) {
  if (type === 'login_success') return <ToneBadge tone="ok">Signed in</ToneBadge>;
  if (type === 'admin_action') return <ToneBadge tone="muted">Admin action</ToneBadge>;
  return <ToneBadge tone="danger">{TYPE_LABEL[type]}</ToneBadge>;
}

export default function ActivityPage() {
  const [data, setData] = useState<ActivityResponse | null>(null);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const [type, setType] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (type) qs.set('type', type);
      if (companyId) qs.set('companyId', companyId);
      if (actor.trim()) qs.set('actor', actor.trim());
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      qs.set('limit', '10000');
      setData(await api<ActivityResponse>(`/admin/activity?${qs.toString()}`));
      setError('');
    } catch (err: any) { setError(err.message ?? String(err)); }
    finally { setBusy(false); }
  }, [type, companyId, actor, from, to]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<{ id: string; name: string }[]>('/admin/activity/companies')
      .then(setCompanies)
      .catch(() => setCompanies([]));
  }, []);

  const rows = data?.items ?? [];
  const pager = useRecordPager(rows, (r) => [
    TYPE_LABEL[r.type], r.actorName ?? '', r.actorEmail ?? '', r.companyName ?? '',
    r.summary, r.ipAddress ?? '', fmtWhen(r.occurredAt),
  ].join(' '));
  const details = detailsId ? rows.find((r) => r.id === detailsId) ?? null : null;
  const companyName = companies.find((c) => c.id === companyId)?.name;

  return (
    <div>
      <ShortcutGuide variant="list" />
      {error && <p className="gv-error">{error}</p>}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(11rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Type</label>
            <select value={type} onChange={(e) => setType(e.target.value)} style={inputStyle}>
              <option value="">All activity</option>
              <option value="login_success">Signed in</option>
              <option value="login_failed">Sign-in failed</option>
              <option value="lockout">Lockout</option>
              <option value="admin_action">Admin action</option>
            </select>
          </div>
          <div className="gv-field">
            <label>Company</label>
            <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} style={inputStyle}>
              <option value="">All companies</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>Admin / user contains</label>
            <input value={actor} onChange={(e) => setActor(e.target.value)} style={inputStyle} placeholder="Name or email" />
          </div>
          <div className="gv-field">
            <label>From</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={inputStyle} />
          </div>
          <div className="gv-field">
            <label>To</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={inputStyle} />
          </div>
        </div>
      </div>

      {data && (
        <SummaryStrip items={[
          { label: 'Signed in', value: data.counts.login_success, tone: 'openSession', onClick: () => setType('login_success'), active: type === 'login_success' },
          { label: 'Failed', value: data.counts.login_failed, tone: 'reject', onClick: () => setType('login_failed'), active: type === 'login_failed' },
          { label: 'Lockouts', value: data.counts.lockout, tone: 'lock', onClick: () => setType('lockout'), active: type === 'lockout' },
          { label: 'Admin actions', value: data.counts.admin_action, tone: 'permissions', onClick: () => setType('admin_action'), active: type === 'admin_action' },
        ]} />
      )}
      {data?.capped && (
        <p className="gv-muted">Showing the latest {data.limit.toLocaleString('en-PK')} matching entries. Narrow the filters for older activity.</p>
      )}
      {busy && data === null && <ListLoading />}
      {data && rows.length === 0 && <ListEmpty>No activity matches these filters.</ListEmpty>}
      {rows.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={pager} noun="activity entries" />
            </div>
            <ListExportButtons
              title="Audit/Login Activity"
              rows={pager.filteredRows}
              criteria={[
                pager.query && `Search: "${pager.query}"`,
                type && `Type: ${TYPE_LABEL[type as ActivityType]}`,
                companyName && `Company: ${companyName}`,
                actor.trim() && `Admin/user contains: "${actor.trim()}"`,
                from && `From: ${from}`,
                to && `To: ${to}`,
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'When', value: (r) => r.occurredAt, kind: 'date', width: 16 },
                { header: 'Type', value: (r) => TYPE_LABEL[r.type], width: 16 },
                { header: 'Actor', value: (r) => (r.actorName ? `${r.actorName} (${r.actorEmail ?? ''})` : r.actorEmail), width: 36 },
                { header: 'Company', value: (r) => r.companyName, width: 28 },
                { header: 'Activity', value: (r) => r.summary, width: 44 },
                { header: 'IP', value: (r) => r.ipAddress, width: 18 },
                { header: 'Device / browser', value: (r) => r.device, width: 44 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>When</th><th>Type</th><th>Actor</th><th>Company</th><th>Activity</th><th>Action</th></tr></thead>
              <tbody>
                {pager.pageRows.map((r) => (
                  <Fragment key={r.id}>
                    <tr>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(r.occurredAt)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{typeBadge(r.type)}</td>
                      <td>
                        <strong>{r.actorName ?? r.actorEmail ?? '—'}</strong>
                        <div className="gv-muted">
                          {[r.actorName ? r.actorEmail : null, r.ipAddress].filter(Boolean).join(' · ') || 'No IP recorded'}
                        </div>
                      </td>
                      <td>{r.companyName ?? <span className="gv-muted">—</span>}</td>
                      <td>{r.summary}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <ActionButton action="details" onClick={() => setDetailsId(r.id)}>Details</ActionButton>
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {details && (
        <DetailsDialog
          title={details.actorName ?? details.actorEmail ?? TYPE_LABEL[details.type]}
          badge={typeBadge(details.type)}
          onClose={() => setDetailsId(null)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">When: </span>{new Date(details.occurredAt).toLocaleString()}</span>
            <span><span className="gv-muted">Type: </span>{TYPE_LABEL[details.type]}</span>
            <span><span className="gv-muted">Actor: </span>{details.actorName ?? '—'}</span>
            <span><span className="gv-muted">Email: </span>{details.actorEmail ?? '—'}</span>
            <span><span className="gv-muted">Company: </span>{details.companyName ?? '—'}</span>
            <span><span className="gv-muted">Activity: </span>{details.summary}</span>
            <span><span className="gv-muted">IP: </span>{details.ipAddress ?? '—'}</span>
            <span><span className="gv-muted">Device / browser: </span>{details.device ?? '—'}</span>
          </div>
        </DetailsDialog>
      )}
    </div>
  );
}
