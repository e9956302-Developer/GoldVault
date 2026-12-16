'use client';

// Notification bell + dropdown (Batch 0, plan §5): identical in the
// SaaS Admin, Company Admin and Employee panels because it lives in
// the shared shell header. Live updates arrive over SSE
// (GET /notifications/stream, fetch + ReadableStream because
// EventSource cannot send the Authorization header); on stream
// failure the badge falls back to 30s polling of the unread count
// while the stream retries with backoff. Opening the dropdown always
// refetches the list and count, so the panel is never stale. No
// sound, no toasts — badge + arrival highlight only (decision D3).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, apiRaw } from '@/lib/api';
import { WaitState } from '@/components/vault-wheel';

export interface NotificationItem {
  id: string;
  type_key: string;
  title: string;
  body: string | null;
  link_path: string | null;
  tone: string;
  read_at: string | null;
  deleted_at: string | null;
  created_at: string;
  company_id: string | null;
  branch_id: string | null;
}

export function toneWord(tone: string): string {
  if (tone === 'urgent') return 'Urgent';
  if (tone === 'attention') return 'Attention';
  return 'Info';
}

export function toneColor(tone: string): string {
  if (tone === 'urgent') return 'var(--gv-danger)';
  if (tone === 'attention') return 'var(--gv-warn)';
  return 'var(--gv-accent)';
}

export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString();
}

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

export default function NotificationBell() {
  const router = useRouter();
  const [count, setCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const wrapRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  openRef.current = open;

  const fetchCount = useCallback(async () => {
    try {
      const res = await api<{ count: number }>('/notifications/unread-count');
      setCount(res.count ?? 0);
    } catch { /* badge keeps its last known value */ }
  }, []);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [list] = await Promise.all([
        api<NotificationItem[]>('/notifications?limit=10'),
        fetchCount(),
      ]);
      setItems(Array.isArray(list) ? list : []);
    } catch (err: any) {
      setError(err.message ?? 'Could not load notifications.');
    } finally {
      setLoading(false);
    }
  }, [fetchCount]);

  // Initial badge + SSE stream with polling fallback.
  useEffect(() => {
    void fetchCount();
    let stopped = false;
    let abort: AbortController | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let backoff = 2000;

    const startPolling = () => {
      if (pollTimer) return;
      pollTimer = setInterval(() => { void fetchCount(); }, 30000);
    };
    const stopPolling = () => {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    };

    const handleEvent = (raw: string) => {
      try {
        const evt = JSON.parse(raw);
        if (evt.kind !== 'notification') return;
        if (typeof evt.unreadCount === 'number') setCount(evt.unreadCount);
        const n = evt.notification as NotificationItem | undefined;
        if (n && openRef.current) {
          setItems((prev) => [n, ...prev.filter((p) => p.id !== n.id)].slice(0, 10));
          setNewIds((prev) => new Set(prev).add(n.id));
          setTimeout(() => {
            setNewIds((prev) => { const next = new Set(prev); next.delete(n.id); return next; });
          }, 3000);
        }
      } catch { /* ignore malformed events */ }
    };

    const connect = async () => {
      if (stopped) return;
      abort = new AbortController();
      try {
        const res = await apiRaw('/notifications/stream', {
          headers: { Accept: 'text/event-stream' },
          signal: abort.signal,
        });
        if (!res.body) throw new Error('No stream body');
        stopPolling();
        backoff = 2000;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            for (const line of block.split('\n')) {
              if (line.startsWith('data:')) handleEvent(line.slice(5).trim());
              // ':' heartbeat comments and other fields are ignored.
            }
          }
        }
        throw new Error('Stream closed');
      } catch {
        if (stopped) return;
        startPolling();
        retryTimer = setTimeout(() => { void connect(); }, backoff);
        backoff = Math.min(backoff * 2, 60000);
      }
    };
    void connect();

    return () => {
      stopped = true;
      abort?.abort();
      stopPolling();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [fetchCount]);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) bellRef.current?.focus();
  }, []);

  // Escape and outside click close; focus returns to the bell.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(true); }
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, close]);

  const toggle = () => {
    if (open) { close(false); return; }
    setOpen(true);
    void fetchList();
  };

  const markAllRead = async () => {
    try {
      await api('/notifications/read-all', { method: 'POST', body: '{}' });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? now })));
      setCount(0);
    } catch (err: any) {
      setError(err.message ?? 'Could not mark all read.');
    }
  };

  const openItem = async (n: NotificationItem) => {
    if (!n.read_at) {
      setItems((prev) => prev.map((p) => (p.id === n.id ? { ...p, read_at: new Date().toISOString() } : p)));
      setCount((c) => Math.max(0, c - 1));
      try { await api(`/notifications/${n.id}/read`, { method: 'POST', body: '{}' }); } catch { /* list refetch on next open corrects it */ }
    }
    close(false);
    if (n.link_path) router.push(n.link_path);
  };

  const sorted = [...items].sort((a, b) => {
    const unreadDiff = (a.read_at ? 1 : 0) - (b.read_at ? 1 : 0);
    if (unreadDiff !== 0) return unreadDiff;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  const today = sorted.filter((n) => isToday(n.created_at));
  const earlier = sorted.filter((n) => !isToday(n.created_at));
  const grouped = today.length > 0 && earlier.length > 0;

  const renderRow = (n: NotificationItem) => (
    <button
      key={n.id}
      type="button"
      className={`gv-notif-row${n.read_at ? '' : ' is-unread'}${newIds.has(n.id) ? ' is-new' : ''}`}
      onClick={() => void openItem(n)}
    >
      <span className="gv-notif-dot" style={{ background: toneColor(n.tone) }} aria-hidden="true" />
      <span className="gv-notif-row-main">
        <span className="gv-notif-row-top">
          <strong>{n.title}</strong>
          <span className="gv-notif-tone" style={{ color: toneColor(n.tone) }}>{toneWord(n.tone)}</span>
        </span>
        {n.body && <span className="gv-notif-body">{n.body}</span>}
        <span className="gv-notif-time" title={new Date(n.created_at).toLocaleString()}>
          {relativeTime(n.created_at)}{n.read_at ? '' : ' · Unread'}
        </span>
      </span>
    </button>
  );

  return (
    <div className="gv-notif-wrap" ref={wrapRef}>
      <button
        ref={bellRef}
        type="button"
        className="gv-notif-bell"
        aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={toggle}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 15.5c-.8-.9-1.2-2-1.2-3.8V9.5a4.8 4.8 0 1 0-9.6 0v2.2c0 1.8-.4 2.9-1.2 3.8L5 17h14Z" />
          <path d="M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {count > 0 && <span className="gv-notif-badge" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div className="gv-notif-panel" role="region" aria-label="Notifications">
          <div className="gv-notif-head">
            <strong>Notifications</strong>
            <span className="spacer" />
            <button type="button" className="gv-notif-markall" onClick={() => void markAllRead()} disabled={count === 0}>
              Mark all read
            </button>
          </div>
          <div className="gv-notif-list">
            {loading && items.length === 0 && <WaitState size="md" />}
            {error && <p className="gv-error gv-notif-empty">{error}</p>}
            {!loading && !error && sorted.length === 0 && <p className="gv-muted gv-notif-empty">No notifications yet.</p>}
            {grouped && today.length > 0 && <p className="gv-notif-group">Today</p>}
            {today.map(renderRow)}
            {grouped && earlier.length > 0 && <p className="gv-notif-group">Earlier</p>}
            {earlier.map(renderRow)}
          </div>
          <button
            type="button"
            className="gv-notif-footer"
            onClick={() => { close(false); router.push('/notifications'); }}
          >
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
}
