import { renderTemplate, wrapDocument } from './template.util';

describe('Print template renderer (spec 10)', () => {
  const data = {
    company_name: 'Irshad Jewellers', doc_no: 'GC-2026-000001', is_return: false,
    lines: [
      { product: 'Gold Cast 21K', net_weight: '10.500' },
      { product: 'Gold Cast 22K', net_weight: '5.250' },
    ],
  };
  it('substitutes fields and escapes HTML', () => {
    expect(renderTemplate('{{company_name}} {{doc_no}}', data)).toBe('Irshad Jewellers GC-2026-000001');
    expect(renderTemplate('{{company_name}}', { company_name: '<b>x</b>' })).toBe('&lt;b&gt;x&lt;/b&gt;');
  });
  it('repeats each blocks per line', () => {
    const out = renderTemplate('{{#each lines}}[{{product}}:{{net_weight}}]{{/each}}', data);
    expect(out).toBe('[Gold Cast 21K:10.500][Gold Cast 22K:5.250]');
  });
  it('if blocks follow truthiness (zero strings are falsy)', () => {
    expect(renderTemplate('{{#if is_return}}RETURN{{/if}}', data)).toBe('');
    expect(renderTemplate('{{#if doc_no}}HAS-NO{{/if}}', data)).toBe('HAS-NO');
  });
  it('missing fields render empty', () => {
    expect(renderTemplate('{{nope}}', data)).toBe('');
  });
  it('wrapDocument applies the paper size', () => {
    expect(wrapDocument('x', '', 'thermal80')).toContain('size: 80mm auto');
    expect(wrapDocument('x', '', 'A4')).toContain('size: A4');
  });
});
