import { issuePure, jobLoss } from './melting.formula';

// Hand-computed from spec section 9.6.
describe('Melting & Refining (spec 9.6)', () => {
  it('issued pure content = gross x purity / 96', () => {
    expect(issuePure('100', '88')).toBe('91.6667');
    expect(issuePure('50', '96')).toBe('50.0000');
  });
  it('loss = issued pure - returned - charges in gold', () => {
    expect(jobLoss('91.6667', '90', '0.5')).toBe('1.1667');
    expect(jobLoss('50.0000', '50', '0')).toBe('0.0000');
  });
});
