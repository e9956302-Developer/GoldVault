'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formEnterChain } from '@/components/use-page-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import {
  ActionButton, ConfirmAction, DetailsDialog, InlineDeleteConfirm,
  ListEmpty, ListLoading, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { CounterPickerField } from '@/components/no-counter-session';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

/**
 * Counter stock transfers (Lane D, 24 Dec 2026) — request /
 * approval / history on the Counters page, beside (never inside)
 * the party balance transfer section. Stock stays on the sending
 * counter while pending; the receiving counter approves (its own
 * employee, or a Manager), rejection needs a reason. A plain
 * employee sends only from their assigned counter.
 */
export interface StockTransferCounter { id: string; branch_id: string; name: string }
interface ProductOpt { id: string; name: string; sku: string | null }
interface TagOpt {
  id: string; tag_no: string; product_id: string; branch_id: string;
  counter_id: string | null; counter_name: string | null; status: string; gross_weight: string;
}
interface StockTransfer {
  id: string; branch_id: string; branch_name: string;
  from_counter_id: string; from_counter_name: string;
  to_counter_id: string; to_counter_name: string;
  product_id: string; product_name: string;
  stock_item_id: string | null; tag_no: string | null;
  qty: string; weight: string; narration: string | null;
  status: 'pending' | 'approved' | 'rejected';
  requested_by_name: string | null; requested_at: string;
  decided_by_name: string | null; decided_at: string | null;
  reject_reason: string | null;
}

const fmtQty = (v: string | number) =>
  Number(v).toLocaleString('en-PK', { maximumFractionDigits: 3 });
const fmtGold = (v: string | number) =>
  Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export function CounterStockTransfers({ counters, myCounterId, mayUseAnyCounter }: {
  counters: StockTransferCounter[];
  myCounterId: string | null;
  mayUseAnyCounter: boolean;
}) {
  const [rows, setRows] = useState<StockTransfer[] | null>(null);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [tags, setTags] = useState<TagOpt[]>([]);
  const [form, setForm] = useState({
    fromCounterId: '', toCounterId: '', productId: '', stockItemId: '',
    qty: '', weight: '', narration: '',
  });
  const [invalid, setInvalid] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<StockTransfer | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [approving, setApproving] = useState<StockTransfer | null>(null);
  const [confirmCreate, setConfirmCreate] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  const markInvalid = (key: string) => (v: boolean) =>
    setInvalid((prev) => (prev[key] === v ? prev : { ...prev, [key]: v }));

  const load = useCallback(async () => {
    try { setRows(await api<StockTransfer[]>('/counter-stock-transfers')); }
    catch { setRows((cur) => cur ?? []); }
  }, []);

  useEffect(() => {
    void load();
    api<ProductOpt[]>('/products?picker=1&limit=200').then(setProducts).catch(() => setProducts([]));
    api<TagOpt[]>('/stock-items?picker=1&status=in_stock').then(setTags).catch(() => setTags([]));
  }, [load]);

  useEffect(() => {
    if (myCounterId && !mayUseAnyCounter) {
      setForm((f) => (f.fromCounterId ? f : { ...f, fromCounterId: myCounterId }));
    }
  }, [myCounterId, mayUseAnyCounter]);

  const counterName = (id: string) => counters.find((c) => c.id === id)?.name ?? '';
  const fromCounter = counters.find((c) => c.id === form.fromCounterId) ?? null;
  const toOptions = counters.filter((c) =>
    c.id !== form.fromCounterId && (!fromCounter || c.branch_id === fromCounter.branch_id));
  const tagOptions = tags.filter((t) =>
    t.status === 'in_stock' && (!form.fromCounterId || t.counter_id === form.fromCounterId));
  const selectedTag = tags.find((t) => t.id === form.stockItemId) ?? null;
  const pending = (rows ?? []).filter((t) => t.status === 'pending');
  const canDecide = (t: StockTransfer) =>
    t.status === 'pending' && (mayUseAnyCounter || t.to_counter_id === myCounterId);
  const pager = useRecordPager(rows ?? [], (t) => [
    t.product_name, t.tag_no ?? '', t.from_counter_name, t.to_counter_name,
    t.status, t.requested_by_name ?? '', t.narration ?? '',
  ].join(' '));
  const statusBadge = (t: StockTransfer) => (
    t.status === 'pending' ? <ToneBadge tone="muted">Pending</ToneBadge>
      : t.status === 'approved' ? <ToneBadge tone="ok">Approved</ToneBadge>
        : <ToneBadge tone="danger">Rejected</ToneBadge>
  );
  const itemLabel = (t: StockTransfer) =>
    t.tag_no ? `${t.tag_no} — ${t.product_name}` : t.product_name;

  function validate(): string {
    if (Object.values(invalid).some(Boolean)) return 'Select each field from its list, or clear it, before sending.';
    if (!form.fromCounterId) return 'Select the sending counter.';
    if (!form.toCounterId) return 'Select the receiving counter.';
    if (!form.productId && !form.stockItemId) return 'Select a product or a tagged stock item.';
    if (!form.stockItemId) {
      const qty = form.qty.trim() === '' ? 0 : Number(form.qty);
      const weight = form.weight.trim() === '' ? 0 : Number(form.weight);
      if (Number.isNaN(qty) || Number.isNaN(weight) || qty < 0 || weight < 0) {
        return 'Quantity and weight must be zero or more.';
      }
      if (qty === 0 && weight === 0) return 'Enter a quantity and/or a weight to transfer.';
    }
    return '';
  }

  function submit() {
    const numErrs = numericFieldErrors();
    if (numErrs.length) { setError(numErrs.join(' ')); return; }
    const problem = validate();
    if (problem) { setError(problem); return; }
    setError('');
    setConfirmCreate(true);
  }

  async function create() {
    if (!fromCounter) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/counter-stock-transfers', {
        method: 'POST',
        body: JSON.stringify({
          branchId: fromCounter.branch_id,
          fromCounterId: form.fromCounterId,
          toCounterId: form.toCounterId,
          productId: form.stockItemId ? undefined : form.productId,
          stockItemId: form.stockItemId || undefined,
          qty: form.stockItemId ? undefined : (form.qty || '0'),
          weight: form.stockItemId ? undefined : (form.weight || '0'),
          narration: form.narration.trim() || undefined,
        }),
      });
      setNotice(`Stock transfer request sent — ${selectedTag ? `${selectedTag.tag_no} (${fmtGold(selectedTag.gross_weight)} g)` : `${products.find((p) => p.id === form.productId)?.name ?? 'Product'}: ${fmtQty(form.qty || '0')} qty / ${fmtGold(form.weight || '0')} g`} from ${counterName(form.fromCounterId)} to ${counterName(form.toCounterId)}. Stock stays at ${counterName(form.fromCounterId)} until ${counterName(form.toCounterId)} approves.`);
      setForm((f) => ({ ...f, toCounterId: '', productId: '', stockItemId: '', qty: '', weight: '', narration: '' }));
      setConfirmCreate(false);
      await load();
      setTimeout(() => formRef.current?.querySelector<HTMLInputElement>('input')?.focus(), 80);
    } catch (err: any) {
      setError(err.message ?? 'Could not send the stock transfer request.');
      setConfirmCreate(false);
    } finally { setBusy(false); }
  }

  async function decide(t: StockTransfer, action: 'approve' | 'reject', reason?: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counter-stock-transfers/${t.id}/${action}`, {
        method: 'POST',
        body: JSON.stringify(reason !== undefined ? { reason } : {}),
      });
      setNotice(action === 'approve'
        ? `Stock transfer approved — ${itemLabel(t)}: ${fmtQty(t.qty)} qty / ${fmtGold(t.weight)} g moved from ${t.from_counter_name} to ${t.to_counter_name}.`
        : `Stock transfer rejected — ${itemLabel(t)} stays at ${t.from_counter_name}.`);
      setApproving(null); setRejecting(null); setRejectReason(''); setDetailsId(null);
      await load();
    } catch (err: any) {
      setError(err.message ?? 'Could not complete the stock transfer decision.');
    } finally { setBusy(false); }
  }

  const details = detailsId ? (rows ?? []).find((t) => t.id === detailsId) ?? null : null;

  return (
    <>
      <h2 style={{ margin: '1.5rem 0 0.75rem' }}>Counter stock transfers</h2>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form
          ref={formRef} noValidate data-enter-chain
          onSubmit={(e) => { e.preventDefault(); submit(); }}
          onKeyDown={(e) => {
            if (e.key === 'F2') { e.preventDefault(); submit(); }
            else if (e.key === 'Escape') {
              e.preventDefault();
              setForm((f) => ({ ...f, toCounterId: '', productId: '', stockItemId: '', qty: '', weight: '', narration: '' }));
              formRef.current?.querySelector<HTMLInputElement>('input')?.focus();
            } else formEnterChain(e);
          }}
          style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}
        >
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 11rem', minWidth: 0 }}>
            <label>From counter</label>
            {/* From: bound plain employee sees own counter read-only,
                no selector; Manager keeps the selector. To stays a
                selector for everyone. */}
            <CounterPickerField
              value={form.fromCounterId}
              options={counters.map((c) => ({ id: c.id, label: c.name }))}
              onChange={(id) => setForm((f) => ({
                ...f, fromCounterId: id,
                toCounterId: f.toCounterId === id ? '' : f.toCounterId,
                stockItemId: '',
              }))}
              onInvalidChange={markInvalid('from')}
              placeholder="Sending counter"
              ariaLabel="From counter"
              allowClear={false}
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 11rem', minWidth: 0 }}>
            <label>To counter</label>
            <SearchSelect
              value={form.toCounterId}
              options={toOptions.map((c) => ({ id: c.id, label: c.name }))}
              onChange={(id) => setForm((f) => ({ ...f, toCounterId: id }))}
              onInvalidChange={markInvalid('to')}
              placeholder="Receiving counter"
              ariaLabel="To counter"
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 14rem', minWidth: 0 }}>
            <label>Product</label>
            <SearchSelect
              value={form.productId}
              options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: p.name }))}
              onChange={(id) => setForm((f) => ({ ...f, productId: id, stockItemId: id ? '' : f.stockItemId }))}
              onInvalidChange={markInvalid('product')}
              placeholder="Select product"
              ariaLabel="Product"
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 12rem', minWidth: 0 }}>
            <label>Tag</label>
            <SearchSelect
              value={form.stockItemId}
              options={tagOptions.map((t) => ({ id: t.id, label: t.tag_no, searchText: t.tag_no }))}
              onChange={(id) => setForm((f) => ({ ...f, stockItemId: id, productId: id ? '' : f.productId }))}
              onInvalidChange={markInvalid('tag')}
              placeholder="Or select tag"
              ariaLabel="Tag"
              emptyText="No tag on the sending counter"
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '0 1 8rem', minWidth: 0 }}>
            <label>Qty</label>
            <NumericInput kind="qty" label="Quantity to transfer" aria-label="Quantity to transfer" placeholder="0" value={selectedTag ? '1' : form.qty} disabled={!!selectedTag} onChange={(e) => setForm((f) => ({ ...f, qty: e.target.value }))} style={{ width: '100%' }} />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '0 1 9rem', minWidth: 0 }}>
            <label>Weight (g)</label>
            <NumericInput kind="weight" label="Weight to transfer in grams" aria-label="Weight to transfer in grams" placeholder="0.000" value={selectedTag ? String(selectedTag.gross_weight) : form.weight} disabled={!!selectedTag} onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))} style={{ width: '100%' }} />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 12rem', minWidth: 0 }}>
            <label>Note</label>
            <input value={form.narration} onChange={(e) => setForm((f) => ({ ...f, narration: e.target.value }))} placeholder="Note (optional)" style={{ width: '100%' }} />
          </div>
          <button className="gv-btn" type="submit" data-gv-no-save-confirm="" disabled={busy} style={{ width: 'auto' }}>
            {busy ? <><VaultWheel size="sm" /> Working…</> : 'Send stock transfer request'}
          </button>
        </form>
      </div>

      <h3 style={{ margin: '0 0 0.75rem' }}>Pending stock approvals{rows ? ` (${pending.length})` : ''}</h3>
      {!rows && <ListLoading />}
      {rows && pending.length === 0 && <ListEmpty>No pending stock transfers.</ListEmpty>}
      {rows && pending.length > 0 && (
        <div className="gv-table-wrap" style={{ marginBottom: '1.25rem' }}>
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Item</th><th>From → To</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th>Requested</th><th>Action</th></tr></thead>
            <tbody>
              {pending.map((t) => (
                <tr key={t.id}>
                  <td>{itemLabel(t)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{t.from_counter_name} → {t.to_counter_name}</td>
                  <td className="gv-num">{fmtQty(t.qty)}</td>
                  <td className="gv-num">{fmtGold(t.weight)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{new Date(t.requested_at).toLocaleString()}{t.requested_by_name && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{t.requested_by_name}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <ActionButton action="details" onClick={() => setDetailsId(t.id)}>Details</ActionButton>
                    {canDecide(t) && (
                      <>
                        <ActionButton action="approve" disabled={busy} onClick={() => setApproving(t)}>Approve</ActionButton>
                        <ActionButton action="reject" disabled={busy} onClick={() => { setRejecting(t); setRejectReason(''); }}>Reject</ActionButton>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3 style={{ margin: '0 0 0.75rem' }}>Stock transfer history{rows ? ` (${rows.length})` : ''}</h3>
      {rows && rows.length === 0 && <ListEmpty>No stock transfers yet.</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={pager} noun="stock transfers" />
            </div>
            <ListExportButtons
              title="Counter stock transfer history"
              pageKey="counters"
              rows={pager.filteredRows}
              criteria={pager.query.trim() ? `Search: "${pager.query.trim()}"` : undefined}
              columns={[
                { header: 'Item', value: (t) => itemLabel(t), width: 30 },
                { header: 'Branch', value: (t) => t.branch_name, width: 20 },
                { header: 'From counter', value: (t) => t.from_counter_name, width: 20 },
                { header: 'To counter', value: (t) => t.to_counter_name, width: 20 },
                { header: 'Qty', value: (t) => Number(t.qty), kind: 'decimal' },
                { header: 'Weight (g)', value: (t) => Number(t.weight), kind: 'gold' },
                { header: 'Status', value: (t) => t.status, width: 14 },
                { header: 'Requested by', value: (t) => t.requested_by_name, width: 20 },
                { header: 'Requested at', value: (t) => t.requested_at, kind: 'date' },
                { header: 'Decided by', value: (t) => t.decided_by_name, width: 20 },
                { header: 'Decided at', value: (t) => t.decided_at, kind: 'date' },
                { header: 'Reject reason', value: (t) => t.reject_reason, width: 26 },
                { header: 'Note', value: (t) => t.narration, width: 26 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Item</th><th>From → To</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th>Status</th><th>Requested</th><th>Action</th></tr></thead>
              <tbody>
                {pager.pageRows.map((t) => (
                  <tr key={t.id}>
                    <td>{itemLabel(t)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{t.from_counter_name} → {t.to_counter_name}</td>
                    <td className="gv-num">{fmtQty(t.qty)}</td>
                    <td className="gv-num">{fmtGold(t.weight)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{statusBadge(t)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(t.requested_at).toLocaleString()}{t.requested_by_name && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{t.requested_by_name}</div>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <ActionButton action="details" onClick={() => setDetailsId(t.id)}>Details</ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {confirmCreate && (
        <ConfirmAction
          title="Send this stock transfer request?"
          impact={`${selectedTag ? `${selectedTag.tag_no} (${fmtGold(selectedTag.gross_weight)} g)` : `${products.find((p) => p.id === form.productId)?.name ?? 'Product'}: ${fmtQty(form.qty || '0')} qty / ${fmtGold(form.weight || '0')} g`} from ${counterName(form.fromCounterId)} to ${counterName(form.toCounterId)}. Nothing moves yet: stock stays at ${counterName(form.fromCounterId)} until ${counterName(form.toCounterId)} approves.${form.narration.trim() ? ` Note: ${form.narration.trim()}` : ''}`}
          confirmLabel="Send request"
          busyLabel="Sending…"
          busy={busy}
          onConfirm={() => void create()}
          onCancel={() => setConfirmCreate(false)}
        />
      )}
      {approving && (
        <ConfirmAction
          title="Approve this stock transfer?"
          impact={`${itemLabel(approving)}: ${fmtQty(approving.qty)} qty / ${fmtGold(approving.weight)} g moves from ${approving.from_counter_name} to ${approving.to_counter_name} now. Branch stock total does not change.`}
          confirmLabel="Approve"
          busyLabel="Approving…"
          busy={busy}
          onConfirm={() => void decide(approving, 'approve')}
          onCancel={() => setApproving(null)}
        />
      )}
      {rejecting && (
        <InlineDeleteConfirm
          title="Reject this stock transfer?"
          impact={`${itemLabel(rejecting)}: ${fmtQty(rejecting.qty)} qty / ${fmtGold(rejecting.weight)} g from ${rejecting.from_counter_name} to ${rejecting.to_counter_name}. Stock stays at ${rejecting.from_counter_name}.`}
          reason={rejectReason}
          onReasonChange={setRejectReason}
          onConfirm={() => {
            if (rejectReason.trim().length < 3) {
              setError('A reject reason of at least 3 characters is required.'); return;
            }
            void decide(rejecting, 'reject', rejectReason.trim());
          }}
          onCancel={() => { setRejecting(null); setRejectReason(''); }}
          busy={busy}
          confirmLabel="Reject transfer"
          busyLabel="Working…"
          reasonLabel="Reason for rejecting stock transfer"
          reasonPlaceholder="Reason (required)"
        />
      )}
      {details && (
        <DetailsDialog
          title={itemLabel(details)}
          badge={statusBadge(details)}
          onClose={() => setDetailsId(null)}
          actions={canDecide(details) ? (
            <>
              <ActionButton action="approve" disabled={busy} onClick={() => setApproving(details)}>Approve</ActionButton>
              <ActionButton action="reject" disabled={busy} onClick={() => { setRejecting(details); setRejectReason(''); }}>Reject</ActionButton>
            </>
          ) : undefined}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Item: </span>{itemLabel(details)}</span>
            <span><span className="gv-muted">Branch: </span>{details.branch_name}</span>
            <span><span className="gv-muted">From: </span>{details.from_counter_name}</span>
            <span><span className="gv-muted">To: </span>{details.to_counter_name}</span>
            <span><span className="gv-muted">Qty: </span>{fmtQty(details.qty)}</span>
            <span><span className="gv-muted">Weight: </span>{fmtGold(details.weight)} g</span>
            <span><span className="gv-muted">Requested: </span>{new Date(details.requested_at).toLocaleString()}{details.requested_by_name ? ` by ${details.requested_by_name}` : ''}</span>
            {details.decided_at && <span><span className="gv-muted">Decided: </span>{new Date(details.decided_at).toLocaleString()}{details.decided_by_name ? ` by ${details.decided_by_name}` : ''}</span>}
            {details.reject_reason && <span><span className="gv-muted">Reject reason: </span>{details.reject_reason}</span>}
            {details.narration && <span><span className="gv-muted">Note: </span>{details.narration}</span>}
          </div>
        </DetailsDialog>
      )}
    </>
  );
}
