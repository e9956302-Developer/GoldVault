import { negateOpeningFigure, OpeningsService } from './openings.service';
import { validateNumericPayload } from '../common/validate';

describe('opening signed figures (owner 24 Dec 2026)', () => {
  it('entered - advance / + we owe maps to opposite stored party balance', () => {
    expect(negateOpeningFigure('-4.250')).toBe('4.250');
    expect(negateOpeningFigure('3')).toBe('-3');
    expect(negateOpeningFigure('-1000')).toBe('1000');
    expect(negateOpeningFigure('2500')).toBe('-2500');
    expect(negateOpeningFigure('0.000')).toBe('0.000');
    expect(negateOpeningFigure('-0')).toBe('0');
  });

  it('gold and amount sign independently in numeric sweep', () => {
    const body: any = { opening: { gold: '-1.500', amount: '2000' } };
    expect(validateNumericPayload(body, '/api/parties')).toEqual([]);
    expect(body.opening).toEqual({ gold: '-1.500', amount: '2000' });
    expect(validateNumericPayload({ opening: { gold: '1.2345', amount: '-10.50' } }, '/api/parties'))
      .toEqual(expect.arrayContaining([
        'Opening gold can have at most 3 decimal places',
        'Opening amount must be a whole number (no paisa)',
      ]));
  });

  it('OB create stores negated entered figures', async () => {
    const calls: any[] = [];
    const client = { query: jest.fn(async (sql: string, params: any[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('deleted_at IS NOT NULL')) return { rows: [] };
      if (sql.includes('FROM branches')) return { rows: [{ id: 'br-1', code: 'MB-001', is_opened: false }] };
      if (sql.includes('FROM parties')) return { rows: [{ id: 'p1' }] };
      if (sql.includes('INSERT INTO opening_balance_documents')) return { rows: [{ id: 'doc1' }] };
      return { rows: [] };
    }) };
    const svc = new OpeningsService(
      { withTenant: jest.fn(async (_c: string, fn: any) => fn(client)) } as any,
      { log: jest.fn() } as any, {} as any, {} as any,
    );
    const user: any = { companyId: 'co-1', branchId: 'br-1', employeeId: 'e1', roles: ['Manager'], rights: ['opening_balances.add'] };
    await svc.createBalanceDoc(user, {
      branchId: 'br-1', asOfDate: '2026-12-24',
      lines: [{ partyId: 'p1', gold: '-4.250', amount: '2500' }],
    });
    const line = calls.find((c) => c.sql.includes('INSERT INTO opening_balance_lines'));
    expect(line.params).toEqual(['doc1', 'p1', '4.250', '-2500', null]);
  });
});
