import { formatBranchSerialNo, formatCompanyDocNo } from './numbering.service';

describe('dual document numbering formats (spec section 8A)', () => {
  it('formats the company-unique number as PREFIX-YEAR-SEQUENCE', () => {
    expect(formatCompanyDocNo('GC', 2026, 123)).toBe('GC-2026-000123');
    expect(formatCompanyDocNo('OB', 2026, 1)).toBe('OB-2026-000001');
  });
  it('formats the branch serial as PREFIX-BRANCH-YEAR-SEQUENCE', () => {
    expect(formatBranchSerialNo('GC', '01', 2026, 123)).toBe('GC-01-2026-000123');
    expect(formatBranchSerialNo('OS', '02', 2027, 9)).toBe('OS-02-2027-000009');
  });
});
