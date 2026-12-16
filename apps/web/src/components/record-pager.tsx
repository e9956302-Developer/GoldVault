'use client';
import { useEffect, useMemo, useState } from 'react';

// RecordPager (owner rule, 6 Dec 2026): EVERY page that shows records
// shows them in pager style with ONE universal search field. The search
// matches against the row's searchable text (all its visible values);
// the page size is selectable — 10, 20, 50 or 100 — and the choice is
// remembered per user. Filtering and paging are client-side over the
// rows the page already loaded.
export const PAGE_SIZES = [10, 20, 50, 100] as const;
const SIZE_KEY = 'gv-page-size';

export type RecordPager<T> = {
  query: string;
  setQuery: (q: string) => void;
  pageSize: number;
  setPageSize: (n: number) => void;
  page: number;
  setPage: (n: number) => void;
  totalPages: number;
  total: number;
  from: number;
  to: number;
  pageRows: T[];
  /** All rows matching the search criteria (every row when none entered) — for Export/Print. */
  filteredRows: T[];
};

function defaultText(row: unknown): string {
  if (row === null || row === undefined) return '';
  if (typeof row !== 'object') return String(row);
  return Object.values(row as Record<string, unknown>)
    .filter((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
    .join(' ');
}

export function useRecordPager<T>(rows: T[], getText?: (row: T) => string): RecordPager<T> {
  const [query, setQueryState] = useState('');
  const [pageSize, setPageSizeState] = useState<number>(() => {
    if (typeof window === 'undefined') return 20;
    const saved = Number(window.localStorage.getItem(SIZE_KEY));
    return (PAGE_SIZES as readonly number[]).includes(saved) ? saved : 20;
  });
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    const text = getText ?? defaultText;
    return rows.filter((r) => text(r).toLowerCase().includes(q));
  }, [rows, query, getText]);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const from = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = Math.min(total, safePage * pageSize);
  const pageRows = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage, pageSize],
  );

  useEffect(() => { if (page !== safePage) setPage(safePage); }, [page, safePage]);

  return {
    query,
    setQuery: (q: string) => { setQueryState(q); setPage(1); },
    pageSize,
    setPageSize: (n: number) => {
      setPageSizeState(n);
      setPage(1);
      try { window.localStorage.setItem(SIZE_KEY, String(n)); } catch { /* private mode */ }
    },
    page: safePage,
    setPage,
    totalPages,
    total,
    from,
    to,
    pageRows,
    filteredRows: filtered,
  };
}

export function RecordPagerBar<T>({ pager, noun = 'records' }: { pager: RecordPager<T>; noun?: string }) {
  const { query, setQuery, pageSize, setPageSize, page, setPage, totalPages, total, from, to } = pager;
  const pageNums = useMemo(() => {
    const nums: number[] = [];
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    for (let n = start; n <= Math.min(totalPages, start + 4); n += 1) nums.push(n);
    return nums;
  }, [page, totalPages]);
  return (
    <div className="gv-pager">
      <input
        className="gv-pager-search"
        type="search"
        data-hotkey="search"
        placeholder="Search…"
        aria-label="Search records"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <span className="gv-pager-count" aria-live="polite">
        {total === 0 ? `No ${noun}` : `Showing ${from}–${to} of ${total} ${noun}`}
      </span>
      <span className="spacer" />
      <label className="gv-pager-size">
        Per page{' '}
        <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label="Records per page">
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </label>
      <span className="gv-pager-nav">
        <button type="button" className="gv-btn-secondary" disabled={page <= 1} onClick={() => setPage(1)} aria-label="First page">«</button>
        <button type="button" className="gv-btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">‹</button>
        {pageNums.map((n) => (
          <button
            key={n}
            type="button"
            className={n === page ? 'gv-btn-primary' : 'gv-btn-secondary'}
            aria-current={n === page ? 'page' : undefined}
            onClick={() => setPage(n)}
          >
            {n}
          </button>
        ))}
        <button type="button" className="gv-btn-secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)} aria-label="Next page">›</button>
        <button type="button" className="gv-btn-secondary" disabled={page >= totalPages} onClick={() => setPage(totalPages)} aria-label="Last page">»</button>
      </span>
    </div>
  );
}
