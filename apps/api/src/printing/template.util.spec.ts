import { isPrintPaper, paperAdaptationCss, renderTemplate, wrapDocument } from './template.util';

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
    expect(wrapDocument('x', '', 'A5')).toContain('size: A5');
  });
});

describe('paper override adaptation (Thermal default + A5 tab)', () => {
  it('only thermal80/A5/A4 are valid papers', () => {
    expect(isPrintPaper('thermal80')).toBe(true);
    expect(isPrintPaper('A5')).toBe(true);
    expect(isPrintPaper('A4')).toBe(true);
    expect(isPrintPaper('thermal')).toBe(false);
    expect(isPrintPaper('a5')).toBe(false);
    expect(isPrintPaper('')).toBe(false);
    expect(isPrintPaper(undefined)).toBe(false);
  });

  it('same paper as designed: no adaptation, body unwrapped', () => {
    expect(paperAdaptationCss('A5', 'A5')).toBe('');
    expect(paperAdaptationCss('thermal80', 'thermal80')).toBe('');
    const doc = wrapDocument('<p>x</p>', '', 'A5', undefined, 'A5');
    expect(doc).not.toContain('gv-paper-adapt');
    expect(doc).toContain('size: A5');
  });

  it('A5-designed body on thermal80: smaller font, tight cells, wrap anywhere, capped width, flex-wrap', () => {
    const css = paperAdaptationCss('A5', 'thermal80');
    expect(css).toContain('gv-paper-adaptation: A5 -> thermal80');
    expect(css).toContain('font-size: 10px');
    expect(css).toContain('padding: 2px 3px');
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain('max-width: 100%');
    expect(css).toContain('flex-wrap: wrap');
    const doc = wrapDocument('<p>x</p>', '.receipt{width:148mm}', 'thermal80', undefined, 'A5');
    expect(doc).toContain('size: 80mm auto; margin: 4mm');
    expect(doc).toContain('<div class="gv-paper-adapt gv-adapt-to-thermal80"><p>x</p></div>');
    // Adaptation comes after the template CSS so it wins on equal specificity.
    expect(doc.indexOf('.receipt{width:148mm}')).toBeLessThan(doc.indexOf('gv-paper-adaptation'));
  });

  it('thermal-designed body on A5/A4 stays readable: larger type and cell padding', () => {
    for (const paper of ['A5', 'A4']) {
      const css = paperAdaptationCss('thermal80', paper);
      expect(css).toContain(`gv-paper-adaptation: thermal80 -> ${paper}`);
      expect(css).toContain('font-size: 12.5px');
      expect(css).toContain('padding: 4px 6px');
      expect(css).toContain('max-width: 100%');
      const doc = wrapDocument('<p>x</p>', '', paper, undefined, 'thermal80');
      expect(doc).toContain(`size: ${paper}; margin: 10mm`);
      expect(doc).toContain(`gv-adapt-to-${paper}`);
    }
  });

  it('A4-designed on A5 shrinks mildly; A5-designed on A4 grows mildly', () => {
    expect(paperAdaptationCss('A4', 'A5')).toContain('font-size: 11px');
    expect(paperAdaptationCss('A4', 'A5')).toContain('padding: 2px 4px');
    expect(paperAdaptationCss('A5', 'A4')).toContain('font-size: 12.5px');
  });
});
