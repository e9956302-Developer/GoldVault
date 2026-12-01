import { AuditService } from './audit.service';

describe('AuditService.logDiff (spec section 11.2)', () => {
  it('writes one entry per changed field with old -> new values, none for unchanged fields', async () => {
    const calls: any[] = [];
    const fakeClient: any = { query: async (sql: string, params: any[]) => { calls.push(params); return { rows: [] }; } };
    const svc = new AuditService();
    await svc.logDiff(
      fakeClient,
      { companyId: 'c1', employeeId: 'e1', entityTable: 'parties', entityId: 'p1' },
      { name: 'Old Name', mobile: '0300', city: 'Lahore' },
      { name: 'New Name', mobile: '0300', city: 'Multan' },
      ['name', 'mobile', 'city'],
    );
    expect(calls.length).toBe(2);
    const byField = Object.fromEntries(calls.map((params) => [params[10], params]));
    expect(byField['name'][11]).toBe('Old Name');
    expect(byField['name'][12]).toBe('New Name');
    expect(byField['city'][11]).toBe('Lahore');
    expect(byField['city'][12]).toBe('Multan');
  });
});
