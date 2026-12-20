'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ActionButton } from '@/components/record-actions';

// Announcement banner (SaaS Admin options plan, option 5, Phase B):
// self-contained company-facing strip. INTEGRATOR WIRING (layout.tsx is
// integrator-owned): render <AnnouncementBanner /> once inside the
// shell, above the page content, for signed-in company users. It is
// safe to mount for every role — the API returns [] for platform
// accounts, and any fetch failure renders nothing.
//
// Shows live, unread announcements for the signed-in company (important
// first). "Mark read" records the read server-side (idempotent) and
// hides the item; read announcements do not reappear.

interface ActiveAnnouncement {
  id: string;
  title: string;
  body: string;
  priority: 'normal' | 'important';
  starts_at: string;
  ends_at: string | null;
  read_at: string | null;
}

export function AnnouncementBanner() {
  const [items, setItems] = useState<ActiveAnnouncement[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await api<ActiveAnnouncement[]>('/announcements/active');
      setItems(all.filter((a) => !a.read_at));
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function markRead(id: string) {
    setBusyId(id);
    try {
      await api(`/announcements/${id}/read`, { method: 'POST', body: '{}' });
      setItems((prev) => prev.filter((a) => a.id !== id));
    } catch {
      // Leave the banner up; the next load reconciles with the server.
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) return null;

  return (
    <div style={{ display: 'grid', gap: '0.5rem', marginBottom: '1rem' }}>
      {items.map((a) => (
        <div
          key={a.id}
          role={a.priority === 'important' ? 'alert' : 'status'}
          className="gv-card"
          style={{
            padding: '0.75rem 1rem',
            borderLeft: `0.3rem solid ${a.priority === 'important' ? 'var(--gv-danger)' : 'var(--gv-accent)'}`,
            display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'start',
          }}
        >
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <strong>{a.title}</strong>
            {a.priority === 'important' && (
              <span style={{ color: 'var(--gv-danger)', marginLeft: '0.5rem' }}>Important</span>
            )}
            <div style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div>
          </div>
          <ActionButton action="markRead" disabled={busyId === a.id}
            onClick={() => void markRead(a.id)}>
            Mark read
          </ActionButton>
        </div>
      ))}
    </div>
  );
}
