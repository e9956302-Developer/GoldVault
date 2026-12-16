'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, apiRaw } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import { SearchSelect } from '@/components/search-select';
import {
  type TemplateRow, VOUCHER_TYPES, voucherLabel,
  selectStyle, badgeStyle, filterGrid, fmtDate,
  useBranches,
  useReportMessages, ReportMessages, useReportGrant, ReportGate, useReportShortcuts,
} from '../shared';
import { ListExportButtons } from '@/components/list-export-buttons';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { PrintPopup, type PrintPaper } from '@/components/print-popup';
import { NO_BRANCH_MESSAGE } from '../shared';

// Print Templates page (split from /reports, 15 Dec 2026; D1 own
// page under Insights). The Print Voucher tool that sat beside it on
// the combined page stays here under its own grant
// (reports.print_voucher) so nothing is orphaned. Summary counts
// come from an unfiltered template list, so filters never distort
// the headline figures.

interface TemplateForm {
  id: string | null; docType: string; name: string; paperSize: string;
  isActive: boolean; css: string; htmlBody: string; branchId: string;
}

// The voucher route returns raw HTML/PDF, not JSON, so it goes through
// apiRaw (same token + transparent refresh as api(), raw Response back).
async function fetchVoucherBlob(docType: string, docId: string, format: 'html' | 'pdf'): Promise<Blob> {
  const res = await apiRaw(`/print/voucher/${encodeURIComponent(docType)}/${encodeURIComponent(docId)}?format=${format}`);
  return res.blob();
}

export default function PrintTemplatesPage() {
  const { ready, granted } = useReportGrant('reports.print_templates');
  const voucherGrant = useReportGrant('reports.print_voucher');
  const { error, notice, fail, note } = useReportMessages();
  const { branches, isManagement, fixedBranchId, noBranch } = useBranches(fail);

  const [templates, setTemplates] = useState<TemplateRow[] | null>(null);
  const [allTemplates, setAllTemplates] = useState<TemplateRow[] | null>(null);
  const [filter, setFilter] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<TemplateForm | null>(null);
  const [restoreSampleId, setRestoreSampleId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [deletedTemplates, setDeletedTemplates] = useState<TemplateRow[] | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const [vType, setVType] = useState('gold_cash');
  const [vId, setVId] = useState('');
  const [vBusy, setVBusy] = useState('');
  const [vPrintOpen, setVPrintOpen] = useState(false);
  const [filterInvalid, setFilterInvalid] = useState(false);
  const [branchFilterInvalid, setBranchFilterInvalid] = useState(false);
  const [formBranchInvalid, setFormBranchInvalid] = useState(false);
  const [formDocTypeInvalid, setFormDocTypeInvalid] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [vTypeInvalid, setVTypeInvalid] = useState(false);

  const load = useCallback(async (docType: string, branchId = '') => {
    setBusy(true);
    try {
      const qs = new URLSearchParams();
      if (docType) qs.set('docType', docType);
      if (branchId) qs.set('branchId', branchId);
      const q = qs.toString();
      setTemplates(await api<TemplateRow[]>(`/print/templates${q ? `?${q}` : ''}`));
    } catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }, [fail]);

  const loadAll = useCallback(async () => {
    try { setAllTemplates(await api<TemplateRow[]>('/print/templates')); }
    catch (err: any) { fail(err); }
  }, [fail]);

  const loadDeleted = useCallback(async () => {
    try { setDeletedTemplates(await api<TemplateRow[]>('/print/templates?deleted=1')); }
    catch (err: any) { fail(err); }
  }, [fail]);

  useEffect(() => { if (granted) { void load(''); void loadAll(); } }, [granted, load, loadAll]);
  // Single-branch employee: templates filter/scope fixed to the own branch.
  useEffect(() => {
    if (!fixedBranchId) return;
    setBranchFilter((cur) => cur || fixedBranchId);
    void load(filter, fixedBranchId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixedBranchId]);
  useEffect(() => { if (showDeleted) void loadDeleted(); }, [showDeleted, loadDeleted]);

  const refresh = useCallback(async () => {
    await load(filter, branchFilter);
    await loadAll();
    if (showDeleted) await loadDeleted();
  }, [load, loadAll, loadDeleted, filter, branchFilter, showDeleted]);

  async function restoreSample(id: string) {
    setBusy(true);
    try {
      await api(`/print/templates/${id}/restore-sample`, { method: 'POST', body: '{}' });
      setRestoreSampleId(null);
      note('Sample design restored.');
      await refresh();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function deleteTemplate(id: string) {
    if (!deleteReason.trim()) { fail(new Error('A reason is required to delete a template.')); return; }
    setBusy(true);
    try {
      await api(`/print/templates/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      note('Template deleted.');
      await refresh();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function restoreTemplate(id: string) {
    setBusy(true);
    try {
      await api(`/print/templates/${id}/restore`, { method: 'POST', body: '{}' });
      note('Template restored.');
      await refresh();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function saveTemplate() {
    if (!form) return;
    if (formDocTypeInvalid) { fail(new Error('Select a document type from the list.')); return; }
    if (formBranchInvalid) { fail(new Error('Select a branch from the list.')); return; }
    setSaving(true);
    try {
      await api('/print/templates', {
        method: 'POST',
        body: JSON.stringify({
          id: form.id ?? undefined,
          docType: form.docType,
          name: form.name,
          htmlBody: form.htmlBody,
          css: form.css,
          paperSize: form.paperSize,
          isActive: form.isActive,
          branchId: form.branchId || undefined,
        }),
      });
      note(form.id ? 'Template saved.' : 'Company template created — it now takes precedence over the platform default for this document type.');
      setForm(null);
      await refresh();
    } catch (err: any) { fail(err); }
    finally { setSaving(false); }
  }

  async function openVoucher(format: 'html' | 'pdf') {
    if (vTypeInvalid) { fail(new Error('Select a document type from the list.')); return; }
    if (!vId.trim()) { fail(new Error('Enter the document id to print.')); return; }
    // Print pop-up (owner, 16 Dec 2026): Thermal default, A5 tab.
    if (format === 'html') { setVPrintOpen(true); return; }
    setVBusy(format);
    try {
      const blob = await fetchVoucherBlob(vType, vId.trim(), format);
      const url = URL.createObjectURL(blob);
      {
        const a = document.createElement('a');
        a.href = url; a.download = `${vType}-${vId.trim()}.pdf`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      note(`${voucherLabel(vType)} voucher downloaded.`);
    } catch (err: any) { fail(err); }
    finally { setVBusy(''); }
  }

  const all = allTemplates ?? [];
  const pager = useRecordPager(templates ?? [], (t) => [
    voucherLabel(t.doc_type), t.name, t.paper_size, t.branch_name ?? '', t.company_id === null ? 'Platform default' : 'Your company',
  ].join(' '));
  const delPager = useRecordPager(deletedTemplates ?? [], (t) => [
    voucherLabel(t.doc_type), t.name, t.delete_reason ?? '',
  ].join(' '));

  const filterBranch = branches.find((b) => b.id === branchFilter);
  const criteria = [
    filter ? `Document type: ${voucherLabel(filter)}` : '',
    filterBranch ? `Branch: ${filterBranch.code ? `${filterBranch.code} - ${filterBranch.name}` : filterBranch.name}` : '',
    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;
  const deletedCriteria = [
    'Deleted templates',
    delPager.query.trim() ? `Search: "${delPager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ');

  useReportShortcuts({
    hasSearch: (templates?.length ?? 0) > 0 || (showDeleted && (deletedTemplates?.length ?? 0) > 0),
    onSave: form ? () => { void saveTemplate(); } : undefined,
    saveEnabled: !!form && !saving && !formBranchInvalid && !formDocTypeInvalid && !!form.name.trim() && !!form.htmlBody.trim(),
  });

  return (
    <ReportGate ready={ready} granted={granted}>
      <ReportMessages error={error} notice={notice} />
      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}
      <SummaryStrip
        loading={allTemplates === null}
        items={[
          { label: 'Templates total', value: all.length },
          { label: 'Branch templates', value: all.filter((t) => t.company_id !== null && t.branch_id).length },
          { label: 'Company templates', value: all.filter((t) => t.company_id !== null && !t.branch_id).length },
          { label: 'Platform samples', value: all.filter((t) => t.company_id === null).length, tone: 'print' },
        ]}
      />
      <div className="gv-card" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
        <p className="gv-muted" style={{ margin: '0 0 0.5rem' }}>
          Platform defaults cannot be edited or deleted — copy one to make it yours.
        </p>
        <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.5rem' }}>
          <div className="gv-field">
            <label>Document type</label>
            <SearchSelect
              ariaLabel="Document type"
              placeholder="All types"
              emptyText="No document type found"
              value={filter}
              options={VOUCHER_TYPES.map((t) => ({ id: t.value, label: t.label, searchText: t.label }))}
              onChange={(id) => { setFilter(id); void load(id, branchFilter); }}
              onInvalidChange={setFilterInvalid}
            />
          </div>
          {isManagement && (
            <div className="gv-field">
              <label>Branch</label>
              <SearchSelect
                ariaLabel="Branch"
                placeholder="All scopes"
                emptyText="No branch found"
                value={branchFilter}
                options={branches.map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
                onChange={(id) => { setBranchFilter(id); void load(filter, id); }}
                onInvalidChange={setBranchFilterInvalid}
              />
            </div>
          )}
          <div>
            <button
              type="button" className="gv-btn" style={{ width: 'auto' }}
              onClick={() => { if (filterInvalid) { fail(new Error('Select a document type from the list.')); return; } if (branchFilterInvalid) { fail(new Error('Select a branch from the list.')); return; } setForm({ id: null, docType: filter || 'gold_cash', name: '', paperSize: 'A4', isActive: true, css: '', htmlBody: '', branchId: branchFilter }); }}
            >
              New company template
            </button>
          </div>
        </div>

        {busy && <WaitState size="md" />}
        {templates && templates.length === 0 && <p className="gv-muted">No templates for this filter.</p>}
        {templates && templates.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="templates" />
              </div>
              <ListExportButtons
                title="Print Templates"
                pageKey="reports.print_templates"
                rows={pager.filteredRows}
                criteria={criteria}
                columns={[
                  { header: 'Document type', value: (t) => voucherLabel(t.doc_type) },
                  { header: 'Name', value: (t) => t.name },
                  { header: 'Owner', value: (t) => `${t.company_id === null ? 'Platform default' : 'Your company'}${t.company_id !== null && !t.created_by ? ' \u2014 Sample, seeded by system' : ''}` },
                  { header: 'Branch', value: (t) => (t.branch_id ? (t.branch_name ?? 'Branch') : 'Company-wide') },
                  { header: 'Paper', value: (t) => t.paper_size },
                  { header: 'Active', value: (t) => (t.is_active ? 'Yes' : 'No') },
                  { header: 'Updated', value: (t) => t.updated_at, kind: 'date' },
                ]}
              />
            </div>
            <div className="gv-table-wrap" style={{ marginBottom: form ? '0.75rem' : 0 }}>
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Document type</th><th>Name</th><th>Owner</th><th>Branch</th><th>Paper</th><th>Active</th><th>Updated</th><th></th></tr></thead>
                <tbody>
                  {pager.pageRows.map((t) => (
                    <tr key={t.id}>
                      <td>{voucherLabel(t.doc_type)}</td>
                      <td>{t.name}</td>
                      <td>{t.company_id === null
                        ? <span style={badgeStyle}>Platform default</span>
                        : <span style={{ ...badgeStyle, color: 'var(--gv-accent)', borderColor: 'var(--gv-accent)' }}>Your company</span>}
                        {t.company_id !== null && !t.created_by && <div className="gv-muted" style={{ fontSize: '0.8rem', marginTop: '0.2rem' }}>Sample — seeded by system</div>}
                      </td>
                      <td>{t.branch_id ? (t.branch_name ?? 'Branch') : <span className="gv-muted">Company-wide</span>}</td>
                      <td>{t.paper_size}</td>
                      <td>{t.is_active ? 'Yes' : 'No'}</td>
                      <td>{fmtDate(t.updated_at)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {t.company_id === null ? (
                          <button
                            type="button" className="gv-btn-secondary"
                            onClick={() => setForm({ id: null, docType: t.doc_type, name: `${t.name} (company copy)`, paperSize: t.paper_size, isActive: true, css: t.css, htmlBody: t.html_body, branchId: isManagement ? '' : fixedBranchId })}
                          >
                            Copy to company
                          </button>
                        ) : (
                          <button
                            type="button" className="gv-btn-secondary"
                            onClick={() => setForm({ id: t.id, docType: t.doc_type, name: t.name, paperSize: t.paper_size, isActive: t.is_active, css: t.css, htmlBody: t.html_body, branchId: t.branch_id ?? '' })}
                          >
                            View / edit
                          </button>
                        )}
                        {t.company_id !== null && t.branch_id && t.doc_type === 'gold_cast' && (restoreSampleId === t.id ? (
                          <>
                            {' '}<span>Restore the sample design for “{t.name}”? </span>
                            <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => void restoreSample(t.id)}>Confirm restore</button>{' '}
                            <button type="button" className="gv-btn-secondary" onClick={() => setRestoreSampleId(null)}>Cancel</button>
                          </>
                        ) : (
                          <>{' '}<button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => setRestoreSampleId(t.id)}>Restore sample design</button></>
                        ))}
                        {t.company_id !== null && (deletingId === t.id ? (
                          <>
                            {' '}<input value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} placeholder="Reason" style={{ width: '9rem' }} />{' '}
                            <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => void deleteTemplate(t.id)}>Confirm</button>{' '}
                            <button type="button" className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                          </>
                        ) : (
                          <>{' '}<button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => { setDeletingId(t.id); setDeleteReason(''); }}>Delete</button></>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <p style={{ margin: '0.5rem 0' }}>
          <label style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
            <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted templates
          </label>
        </p>
        {showDeleted && deletedTemplates !== null && (
          deletedTemplates.length === 0
            ? <p className="gv-muted">No deleted templates.</p>
            : (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                    <RecordPagerBar pager={delPager} noun="deleted templates" />
                  </div>
                  <ListExportButtons
                    title="Deleted Print Templates"
                    pageKey="reports.print_templates"
                    rows={delPager.filteredRows}
                    criteria={deletedCriteria}
                    columns={[
                      { header: 'Document type', value: (t) => voucherLabel(t.doc_type) },
                      { header: 'Name', value: (t) => t.name },
                      { header: 'Delete reason', value: (t) => t.delete_reason ?? null },
                    ]}
                  />
                </div>
                <div className="gv-table-wrap" style={{ marginBottom: '0.75rem' }}>
                  <table className="gv-table" style={{ width: '100%' }}>
                    <thead><tr><th>Document type</th><th>Name</th><th>Delete reason</th><th></th></tr></thead>
                    <tbody>
                      {delPager.pageRows.map((t) => (
                        <tr key={t.id}>
                          <td>{voucherLabel(t.doc_type)}</td>
                          <td>{t.name}</td>
                          <td>{t.delete_reason ?? '—'}</td>
                          <td>{restoringId === t.id ? (
                            <><span>Restore “{t.name}”? </span>
                            <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => { setRestoringId(null); void restoreTemplate(t.id); }}>Confirm restore</button>{' '}
                            <button type="button" className="gv-btn-secondary" onClick={() => setRestoringId(null)}>Cancel</button></>
                          ) : (
                            <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => setRestoringId(t.id)}>Restore</button>
                          )}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )
        )}

        {form && (
          <div data-enter-chain style={{ borderTop: '1px solid var(--gv-line)', paddingTop: '0.5rem' }}>
            <h4 style={{ margin: '0 0 0.5rem' }}>{form.id ? `Edit template — ${form.name}` : 'New company template'}</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field">
                <label>Document type</label>
                <SearchSelect ariaLabel="Document type" emptyText="No document type found" disabled={!!form.id} allowClear={false}
                  value={form.docType} options={VOUCHER_TYPES.map((t) => ({ id: t.value, label: t.label, searchText: t.label }))}
                  onChange={(id) => setForm({ ...form, docType: id })} onInvalidChange={setFormDocTypeInvalid} />
              </div>
              <div className="gv-field">
                <label>Name</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              {isManagement && (
                <div className="gv-field">
                  <label>Scope</label>
                  <SearchSelect
                    ariaLabel="Scope"
                    placeholder="Company-wide"
                    emptyText="No branch found"
                    value={form.branchId}
                    options={branches.map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
                    onChange={(id) => setForm({ ...form, branchId: id })}
                    onInvalidChange={setFormBranchInvalid}
                  />
                </div>
              )}
              <div className="gv-field">
                <label>Paper size</label>
                <select value={form.paperSize} onChange={(e) => setForm({ ...form, paperSize: e.target.value })} style={selectStyle}>
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                  <option value="thermal80">Thermal 80mm</option>
                </select>
              </div>
              <div className="gv-field">
                <label>Active</label>
                <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', paddingTop: '0.55rem' }}>
                  <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                </label>
              </div>
            </div>
            <div className="gv-field">
              <label>CSS</label>
              <textarea value={form.css} onChange={(e) => setForm({ ...form, css: e.target.value })} rows={4} style={{ width: '100%', fontFamily: 'monospace', fontSize: '0.85rem' }} />
            </div>
            <div className="gv-field">
              <label>HTML body</label>
              <textarea value={form.htmlBody} onChange={(e) => setForm({ ...form, htmlBody: e.target.value })} rows={14} style={{ width: '100%', fontFamily: 'monospace', fontSize: '0.85rem' }} />
            </div>
            <p className="gv-muted">
              Placeholders: {'{{company_name}}'}, {'{{doc_no}}'}, {'{{party_name}}'}, {'{{#each lines}}…{{/each}}'}
            </p>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={saving || formBranchInvalid || formDocTypeInvalid || !form.name.trim() || !form.htmlBody.trim()} onClick={() => void saveTemplate()}>
                {saving ? <><VaultWheel size="sm" /> Saving…</> : form.id ? 'Save changes' : 'Create template'}
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => setForm(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {voucherGrant.granted && (
        <div className="gv-card" style={{ padding: '0.75rem 1rem' }}>
          <h3 style={{ margin: '0 0 0.5rem' }}>Print Voucher</h3>
          <div data-enter-chain style={{ ...filterGrid, marginBottom: '0.25rem' }}>
            <div className="gv-field">
              <label>Document type</label>
              <SearchSelect
                ariaLabel="Document type"
                emptyText="No document type found"
                value={vType}
                options={VOUCHER_TYPES.map((t) => ({ id: t.value, label: t.label, searchText: t.label }))}
                onChange={setVType}
                onInvalidChange={setVTypeInvalid}
              />
            </div>
            <div className="gv-field">
              <label>Document id</label>
              <input value={vId} onChange={(e) => setVId(e.target.value)} placeholder="e.g. 3f8a…" />
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={!!vBusy} onClick={() => void openVoucher('html')}>
                'Print'
              </button>
              <button type="button" className="gv-btn-secondary" disabled={!!vBusy} onClick={() => void openVoucher('pdf')}>
                {vBusy === 'pdf' ? <><VaultWheel size="sm" /> Preparing…</> : 'Download PDF'}
              </button>
            </div>
          </div>
        </div>
      )}
      {vPrintOpen && (
        <PrintPopup
          title={`Print ${voucherLabel(vType)}`}
          papers={['thermal80', 'A5', 'A4']}
          onClose={() => setVPrintOpen(false)}
          loadHtml={async (paper: PrintPaper) => {
            const res = await apiRaw(`/print/voucher/${encodeURIComponent(vType)}/${encodeURIComponent(vId.trim())}?paper=${paper}`);
            return res.text();
          }}
        />
      )}
    </ReportGate>
  );
}
