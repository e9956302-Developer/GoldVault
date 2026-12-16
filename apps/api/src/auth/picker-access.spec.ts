import { assertActionAccess, canUsePicker, hasPickerOperationRight } from './rights';
import { PartiesService } from '../parties/parties.service';
import { CountersService } from '../counters/counters.service';
import { ProductsService } from '../products/products.service';
import { AuthedUser } from './auth.types';

function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return { employeeId:'e1', companyId:'c1', branchId:'b1', sessionId:'s1', deviceId:null,
    isPlatform:false, roles:['Manager'], rights, modules:[], pages:[], totpPending:false, ...extra };
}
function fakeDb(rows:any[]=[]){ const calls:string[]=[]; const params:any[]=[];
  const run=async(sql:string,p?:any)=>{calls.push(sql.replace(/\s+/g,' '));params.push(p);return{rows,rowCount:rows.length};};
  return {calls,params,withTenant:jest.fn(async(_c:string,fn:any)=>fn({query:run}))}; }
const parties=(db:any)=>new PartiesService(db as any,{log:jest.fn(),logDiff:jest.fn()} as any,{} as any);
const counters=(db:any)=>new CountersService(db as any,{log:jest.fn()} as any,{ } as any);
const products=(db:any)=>new ProductsService(db as any,{log:jest.fn(),logDiff:jest.fn()} as any);

describe('transaction picker access',()=>{
  const tx=user(['gold_cash.receive.create']);
  it('transaction-only loads all three pickers via route guard',()=>{
    for(const u of ['/api/parties?picker=1','/api/counters?picker=1','/api/products?picker=1','/api/parties/p1/balance'])
      expect(()=>assertActionAccess(tx,'GET',u)).not.toThrow();
  });
  it('full lists summary history sessions still refused',()=>{
    for(const u of ['/api/parties','/api/parties/summary','/api/parties/p1/history','/api/counters','/api/counters/sessions','/api/products','/api/products/summary','/api/products/p1/history'])
      expect(()=>assertActionAccess(tx,'GET',u)).toThrow(/Missing right/);
  });
  it('revoked master view still picker; no operation refused; package ceiling',()=>{
    const rev=user(['gold_cash.receive.create','parties.view'],{revokedRights:['parties.view']});
    expect(()=>assertActionAccess(rev,'GET','/api/parties?picker=1')).not.toThrow();
    expect(()=>assertActionAccess(rev,'GET','/api/parties')).toThrow(/parties\.view/);
    expect(hasPickerOperationRight(user(['dashboard.view','reports.view']))).toBe(false);
    expect(()=>assertActionAccess(user(['dashboard.view']),'GET','/api/parties?picker=1')).toThrow();
    expect(hasPickerOperationRight(user(['gold_cash.receive.create'],{modules:['gold_cast']}))).toBe(false);
    expect(canUsePicker(user(['parties.view']),'parties.view')).toBe(true);
  });
  it('picker payloads minimal, tenant scoped, never deleted',async()=>{
    let db=fakeDb([{id:'p1',name:'A'}]);
    await parties(db).list(tx,'',50,0,true,true); // deleted=1 ignored in picker
    expect(db.calls[0]).toContain('p.company_id'); expect(db.calls[0]).toContain('deleted_at IS NULL');
    expect(db.calls[0]).not.toMatch(/cnic|address|gold_balance|amount_balance/);
    expect(db.params[0]).toContain('c1');
    db=fakeDb(); await counters(db).list(tx,true,true);
    expect(db.calls[0]).not.toMatch(/opening_gold|opening_cash|gold_in_hand|cash_in_hand/);
    expect(db.calls[0]).toContain('deleted_at IS NULL');
    db=fakeDb(); await products(db).list(tx,'',100,0,'',true,true);
    expect(db.calls[0]).toContain('mul_factor'); expect(db.calls[0]).not.toMatch(/share_|stock_qty|labour_jeweller, p\.is_scrap/);
    expect(db.calls[0]).toContain('deleted_at IS NULL');
  });
  it('single party balance preview only, tenant scoped',async()=>{
    const db=fakeDb([{id:'p1',gold_balance:'1',amount_balance:'2'}]);
    await expect(parties(db).balancePreview(tx,'p1')).resolves.toMatchObject({id:'p1'});
    expect(db.params[0]).toEqual(['p1','c1']);
    await expect(parties(fakeDb()).balancePreview(user(['dashboard.view']),'p1')).rejects.toThrow(/parties\.view/);
  });
  it('service full list refused without view',async()=>{
    await expect(parties(fakeDb()).list(tx)).rejects.toThrow(/parties\.view/);
    await expect(counters(fakeDb()).list(tx)).rejects.toThrow(/counters\.view/);
    await expect(products(fakeDb()).list(tx)).rejects.toThrow(/products\.view/);
  });
});
