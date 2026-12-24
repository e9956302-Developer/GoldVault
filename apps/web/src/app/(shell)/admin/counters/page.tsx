'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ShortcutGuide } from '../page-shortcuts';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { ActionButton, ConfirmAction, DeletedBadge, DetailsDialog, InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge } from '@/components/record-actions';
import { SearchSelect } from '@/components/search-select';
import { VaultWheel } from '@/components/vault-wheel';

// Counters (owner, 24 Dec 2026): creation/deletion SaaS Admin only.
interface Counter { id:string; company_id:string; company_name:string; branch_id:string; branch_name:string; branch_code:string; name:string; deleted_at:string|null; delete_reason:string|null; open_session_id:string|null; assigned_employees:number }
interface Company { id:string; name:string }
interface Branch { id:string; companyId:string; name:string; code:string; deletedAt:string|null }
export default function AdminCountersPage(){
 const [tab,setTab]=useState<RecordTabKey>('existing'); const [rows,setRows]=useState<Counter[]|null>(null);
 const [companies,setCompanies]=useState<Company[]>([]); const [branches,setBranches]=useState<Branch[]>([]);
 const [companyId,setCompanyId]=useState(''); const [branchId,setBranchId]=useState(''); const [filterCompanyId,setFilterCompanyId]=useState(''); const [filterBranchId,setFilterBranchId]=useState(''); const [name,setName]=useState('');
 const [showDeleted,setShowDeleted]=useState(false); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [notice,setNotice]=useState('');
 const [details,setDetails]=useState<Counter|null>(null); const [renaming,setRenaming]=useState<Counter|null>(null); const [renameText,setRenameText]=useState('');
 const [deleting,setDeleting]=useState<Counter|null>(null); const [reason,setReason]=useState(''); const [restoring,setRestoring]=useState<Counter|null>(null);
 const load=useCallback(async(del=showDeleted)=>{ try{ const [c,co,br]=await Promise.all([api<Counter[]>(`/admin/counters${del?'?deleted=1':''}`),api<Company[]>('/admin/companies'),api<Branch[]>('/admin/branches')]); setRows(c); setCompanies(co); setBranches(br.filter(b=>!b.deletedAt)); }catch(e:any){setError(e.message)} },[showDeleted]);
 useEffect(()=>{void load()},[load]);
 // Deep link (owner, 24 Dec 2026): ?company=&branch= (aliases companyId/branchId)
 // from a branch's Counters count preselects list filters + create form.
 useEffect(()=>{ const q=new URLSearchParams(window.location.search); const co=q.get('company')||q.get('companyId')||''; const br=q.get('branch')||q.get('branchId')||''; if(co){setFilterCompanyId(co);setCompanyId(co);} if(br){setFilterBranchId(br);setBranchId(br);} },[]);
 function changeFilter(co:string,br:string){ setFilterCompanyId(co); setFilterBranchId(br); if(co)setCompanyId(co); if(br)setBranchId(br); const url=new URL(window.location.href); if(co)url.searchParams.set('company',co);else url.searchParams.delete('company'); if(br)url.searchParams.set('branch',br);else url.searchParams.delete('branch'); url.searchParams.delete('companyId'); url.searchParams.delete('branchId'); window.history.replaceState(null,'',url.toString()); }
 const filteredRows=(rows??[]).filter(c=>(!filterCompanyId||c.company_id===filterCompanyId)&&(!filterBranchId||c.branch_id===filterBranchId));
 const filterCompany=companies.find(c=>c.id===filterCompanyId)??null; const filterBranch=branches.find(b=>b.id===filterBranchId)??null;
 const invalidFilter=!!rows&&((!!filterCompanyId&&companies.length>0&&!filterCompany)||(!!filterBranchId&&branches.length>0&&!filterBranch));
 const pager=useRecordPager(filteredRows,c=>[c.name,c.company_name,c.branch_name,c.branch_code].join(' '));
 async function run(fn:()=>Promise<any>,msg:string){setBusy(true);setError('');setNotice('');try{await fn();setNotice(msg);await load();}catch(e:any){setError(e.message)}finally{setBusy(false)}}
 const branchOpts=branches.filter(b=>!companyId||b.companyId===companyId);
 return <div><ShortcutGuide/>{error&&<p className="gv-error">{error}</p>}{notice&&<p data-gv-success style={{color:'var(--gv-accent)'}}>{notice}</p>}
 <RecordTabs createLabel="Create New Counter" existingLabel={`Existing Counters${rows?` (${filteredRows.length})`:''}`} active={tab} onChange={setTab}/>
 {tab==='create'&&<div className="gv-card" style={{padding:'1rem'}}><form noValidate onSubmit={e=>{e.preventDefault(); if(!companyId||!branchId||!name.trim()){setError('Select company and branch, and enter counter name.');return;} void run(async()=>{await api('/admin/counters',{method:'POST',body:JSON.stringify({companyId,branchId,name:name.trim()})});setName('');setTab('existing');},'Counter created.');}} style={{display:'flex',gap:'0.75rem',flexWrap:'wrap',alignItems:'end'}}>
  <div className="gv-field"><label>Company</label><SearchSelect ariaLabel="Company" placeholder="Select company…" value={companyId} options={companies.map(c=>({id:c.id,label:c.name}))} onChange={id=>{setCompanyId(id);setBranchId('');}}/></div>
  <div className="gv-field"><label>Branch</label><SearchSelect ariaLabel="Branch" placeholder="Select branch…" value={branchId} options={branchOpts.map(b=>({id:b.id,label:`${b.code} - ${b.name}`}))} onChange={setBranchId}/></div>
  <div className="gv-field"><label>Counter name</label><input value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Counter 1" maxLength={80}/></div>
  <button className="gv-btn" disabled={busy}>{busy?<><VaultWheel size="sm"/> Saving…</>:'Add counter'}</button></form></div>}
 {tab==='existing'&&<><div style={{display:'flex',flexWrap:'wrap',gap:'0.5rem',alignItems:'end',marginBottom:'0.5rem'}}>
 <div className="gv-field" style={{marginBottom:0}}><label>Company</label><SearchSelect ariaLabel="Filter company" placeholder="All companies" value={filterCompanyId} options={[{id:'',label:'All companies'},...companies.map(c=>({id:c.id,label:c.name}))]} onChange={id=>changeFilter(id,'')}/></div>
 <div className="gv-field" style={{marginBottom:0}}><label>Branch</label><SearchSelect ariaLabel="Filter branch" placeholder="All branches" value={filterBranchId} options={[{id:'',label:'All branches'},...branches.filter(b=>!filterCompanyId||b.companyId===filterCompanyId).map(b=>({id:b.id,label:`${b.code} - ${b.name}`}))]} onChange={id=>{const b=branches.find(x=>x.id===id);changeFilter(b?b.companyId:filterCompanyId,id);}}/></div>
 {(filterCompanyId||filterBranchId)&&<button type="button" className="gv-btn-secondary" onClick={()=>changeFilter('','')}>Clear filter</button>}
 </div><div style={{display:'flex',flexWrap:'wrap',gap:'0.5rem',alignItems:'center'}}><div style={{flex:'1 1 20rem'}}><RecordPagerBar pager={pager} noun="counters"/></div>
 <ListExportButtons title={showDeleted?'Deleted counters':'Existing counters'} criteria={[filterCompany&&`Company: ${filterCompany.name}`,filterBranch&&`Branch: ${filterBranch.code} - ${filterBranch.name}`,pager.query&&`Search: "${pager.query}"`].filter(Boolean).join(' · ')||undefined} rows={pager.filteredRows} columns={[{header:'Counter',value:c=>c.name},{header:'Company',value:c=>c.company_name},{header:'Branch',value:c=>`${c.branch_code} - ${c.branch_name}`},{header:'Assigned employees',value:c=>c.assigned_employees},{header:'Session',value:c=>showDeleted?'Deleted':c.open_session_id?'Open':'Closed'}]}/>
 <ShowDeletedToggle showDeleted={showDeleted} noun="counters" onToggle={()=>{const n=!showDeleted;setShowDeleted(n);void load(n);}}/></div>
 {!rows&&<ListLoading/>}{rows&&filteredRows.length===0&&<ListEmpty>{invalidFilter?'No counters — the selected company/branch was not found. Clear the filter to see all counters.':(filterCompanyId||filterBranchId)?'No counters for the selected company/branch.':showDeleted?'No deleted counters.':'No counters yet.'}</ListEmpty>}
 {rows&&filteredRows.length>0&&<div className="gv-table-wrap"><table className="gv-table" style={{width:'100%'}}><thead><tr><th>Counter</th><th>Company</th><th>Branch</th><th>Assigned</th><th>Session</th><th>Action</th></tr></thead><tbody>
 {pager.pageRows.map(c=><tr key={c.id}><td><strong>{c.name}</strong>{showDeleted&&c.delete_reason&&<div className="gv-muted">{c.delete_reason}</div>}</td><td>{c.company_name}</td><td>{c.branch_code} - {c.branch_name}</td><td>{c.assigned_employees}</td><td>{showDeleted?<DeletedBadge/>:c.open_session_id?<ToneBadge tone="ok">Open</ToneBadge>:<ToneBadge tone="muted">Closed</ToneBadge>}</td>
 <td style={{whiteSpace:'nowrap'}}>{deleting?.id===c.id?<InlineDeleteConfirm impact={`Deleting ${c.name} removes it from ${c.company_name}.`} reason={reason} onReasonChange={setReason} busy={busy} reasonLabel={`Reason for deleting ${c.name}`} onCancel={()=>setDeleting(null)} onConfirm={()=>void run(async()=>{await api(`/admin/counters/${c.id}`,{method:'DELETE',body:JSON.stringify({reason:reason.trim()})});setDeleting(null);},'Counter deleted.')}/>:
 renaming?.id===c.id?<><input autoFocus aria-label="Counter name" value={renameText} onChange={e=>setRenameText(e.target.value)}/> <ActionButton action="confirm" disabled={busy} onClick={()=>void run(async()=>{await api(`/admin/counters/${c.id}`,{method:'PATCH',body:JSON.stringify({name:renameText.trim()})});setRenaming(null);},'Counter renamed.')}>Save name</ActionButton><ActionButton action="cancel" onClick={()=>setRenaming(null)}>Cancel</ActionButton></>:
 <><ActionButton action="details" onClick={()=>setDetails(c)}>Details</ActionButton>{!showDeleted&&<><ActionButton action="rename" onClick={()=>{setRenaming(c);setRenameText(c.name);}}>Rename</ActionButton>{!c.open_session_id&&<ActionButton action="delete" onClick={()=>{setDeleting(c);setReason('');}}>Delete</ActionButton>}</>}{showDeleted&&<ActionButton action="restore" disabled={busy} onClick={()=>setRestoring(c)}>Restore</ActionButton>}</>}</td></tr>)}
 </tbody></table></div>}</>}
 {details&&<DetailsDialog title={details.name} onClose={()=>setDetails(null)}><p>{details.company_name} · {details.branch_code} - {details.branch_name}</p><p>Assigned employees: {details.assigned_employees}</p></DetailsDialog>}
 {restoring&&<ConfirmAction title="Restore this counter?" impact={`${restoring.name} returns to ${restoring.company_name}.`} confirmLabel="Restore" busyLabel="Restoring…" busy={busy} onCancel={()=>setRestoring(null)} onConfirm={()=>{const id=restoring.id;setRestoring(null);void run(()=>api(`/admin/counters/${id}/restore`,{method:'POST',body:'{}'}),'Counter restored.');}}/>}
 </div>;
}
