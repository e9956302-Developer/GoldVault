import { CrmService } from './crm.service';

/**
 * Tenant isolation (Lane C2): RLS is ENABLEd, not FORCEd, and the API
 * connects as table owner, so only explicit company_id predicates isolate.
 * Pins company-scoped template selection, template/message-log/follow-up/
 * occasion lists, party and document FK ownership, and owner-summary
 * aggregates.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

function fakeDb(respond: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = respond(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new CrmService(db as any, { log: jest.fn() } as any);
}

describe('CRM tenant isolation', () => {
  it('template list and by-id toggle are company-scoped', async () => {
    const db = fakeDb();
    const svc = service(db);
    await svc.listTemplates(user);
    await expect(svc.setTemplateActive(user, 'foreign', false)).rejects.toThrow('Template not found');
    expect(db.calls[0].sql).toContain('company_id = $1');
    expect(db.calls[0].params).toEqual(['co-1']);
    expect(db.calls[1].sql).toContain('company_id = $3');
    expect(db.calls[1].params).toEqual(['foreign', false, 'co-1']);
  });

  it('send selects the template and party only inside the caller company', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM companies')) return [{ name: 'Own Jewellers' }];
      if (sql.includes('FROM parties')) return [{ id: 'party-1', name: 'Own Party', mobile: '0300-1234567', gold_balance: 0, amount_balance: 0 }];
      if (sql.includes('FROM crm_templates')) return [{ body: 'Hello' }];
      if (sql.startsWith('INSERT INTO message_log')) return [{ id: 'msg-1' }];
      return [];
    });
    const res = await service(db).send(user, {
      partyId: 'party-1', channel: 'whatsapp', templateKind: 'balance_followup',
    });
    expect(res.status).toBe('queued');
    const party = db.calls.find((c) => c.sql.includes('FROM parties'))!;
    expect(party.sql).toContain('p.company_id = $2');
    expect(party.sql).toContain('b.company_id = $2');
    const template = db.calls.find((c) => c.sql.includes('FROM crm_templates'))!;
    expect(template.sql).toContain('company_id = $2');
    expect(template.params).toEqual(['balance_followup', 'co-1']);
  });

  it('send refuses a foreign party before rendering anything', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM companies') ? [{ name: 'Own Jewellers' }] : []));
    await expect(service(db).send(user, {
      partyId: 'foreign-party', channel: 'sms', templateKind: 'occasion',
    })).rejects.toThrow('Party not found');
    expect(db.calls.some((c) => c.sql.includes('crm_templates'))).toBe(false);
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO message_log'))).toBe(false);
  });

  it('message log, follow-ups and occasions are company-scoped', async () => {
    const db = fakeDb();
    const svc = service(db);
    await svc.messageLog(user);
    await svc.followups(user, 30);
    await svc.occasions(user, '2026-12-14');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    const followups = db.calls.find((c) => c.sql.includes('party_balances'))!;
    expect(followups.sql).toContain('p.company_id = $2');
    expect(followups.sql).toContain('b.company_id = $2');
    expect(followups.sql).toContain('e.company_id = $2');
    const occasions = db.calls.find((c) => c.sql.includes('birthday'))!;
    expect(occasions.sql.match(/company_id = \$2/g)).toHaveLength(2); // both UNION branches
  });

  it('notify-ready refuses a foreign order/repair document', async () => {
    const db = fakeDb();
    await expect(service(db).notifyReady(user, { kind: 'order', docId: 'foreign', channel: 'whatsapp' }))
      .rejects.toThrow('Document not found');
    expect(db.calls[0].sql).toContain('jewellery_order_documents');
    expect(db.calls[0].sql).toContain('company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign', 'co-1']);
  });

  it('owner summary aggregates are company-scoped', async () => {
    const db = fakeDb(() => [{ n: 0, amount: 0, amount_delta: 0, cash: 0, gold: 0 }]);
    await service(db).ownerSummary(user, 'br-1', '2026-12-14');
    expect(db.calls).toHaveLength(5);
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    const inHand = db.calls.find((c) => c.sql.includes('counter_sessions'))!;
    expect(inHand.sql).toContain('s.company_id = $2');
    expect(inHand.sql).toContain('counter_movements WHERE company_id = $2');
  });
});
