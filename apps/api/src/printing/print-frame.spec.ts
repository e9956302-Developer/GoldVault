import {
  buildPrintFooter, buildPrintHeader, docTitle, frameInfoFromRecord,
  printFrameCss, GOLDVAULT_TAGLINE,
} from './print-frame';
import { wrapDocument } from './template.util';
import { PrintingService } from './printing.service';

/** Professional print frame (owner, 16 Dec 2026): standard header/footer
 *  injected around EVERY template body — custom templates included. */

const record = {
  company_name: 'Gujrat Jewellers', branch_name: 'Main Branch', branch_code: 'MB-001',
  branch_address: '12 Sarafa Bazaar, Gujrat', branch_phone: '0300-1234567',
  branch_email: 'main@gujrat.example', company_address: 'HQ Road',
  company_phone: '053-111', company_email: 'hq@gujrat.example',
  company_website: 'www.gujrat.example',
  company_logo_data_uri: 'data:image/png;base64,iVBORw0KGgo=',
  generated_by: 'Waqar', generated_at: '16 Dec 2026, 5:42 pm',
};
const info = frameInfoFromRecord('gold_cast', record, new Date('2026-12-16T12:42:00Z'));

describe('print frame header', () => {
  it('A4: logo, company prominent, branch name+code, contact, title, generated-by', () => {
    const html = buildPrintHeader(info, 'A4');
    expect(html).toContain('<img class="gv-logo" src="data:image/png;base64,iVBORw0KGgo="');
    expect(html).toContain('Gujrat Jewellers');
    expect(html).toContain('Main Branch (MB-001)');
    expect(html).toContain('12 Sarafa Bazaar, Gujrat · 0300-1234567 · main@gujrat.example · www.gujrat.example');
    expect(html).toContain('Gold Cast Receipt');
    expect(html).toContain('By: Waqar');
    // Branch contact wins over company contact.
    expect(html).not.toContain('HQ Road');
  });

  it('company contact is the fallback; missing fields omitted, no blank labels', () => {
    const bare = frameInfoFromRecord('payslip', {
      company_name: 'Solo Jewellers', branch_name: 'Only Branch',
      company_phone: '0321-999', generated_at: 'x',
    }, new Date());
    const html = buildPrintHeader(bare, 'A5');
    expect(html).toContain('0321-999');
    expect(html).not.toContain('gv-contact"> ·');
    expect(html).not.toContain('<img');
    expect(html).toContain('Salary Payslip');
  });

  it('escapes company/branch text and rejects a non-raster logo URI', () => {
    const evil = frameInfoFromRecord('expense', {
      company_name: '<script>alert(1)</script>', branch_name: 'B & Co',
      company_logo_data_uri: 'data:image/svg+xml;base64,PHNjcmlwdD4=',
    }, new Date());
    const html = buildPrintHeader(evil, 'A4');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<img');
  });

  it('titles: Gold/Cash names its direction, unknown types humanise', () => {
    expect(docTitle('gold_cash', { kind: 'receive' })).toBe('Gold / Cash Receive Receipt');
    expect(docTitle('gold_cash', { kind: 'payment' })).toBe('Gold / Cash Payment Receipt');
    expect(docTitle('visit_summary')).toBe('Customer Visit Summary');
    expect(docTitle('some_new_doc')).toBe('Some New Doc');
  });
});

describe('print frame footer', () => {
  it('A4/A5: @page margin boxes carry brand, tagline, generated time, Page X of Y', () => {
    const css = printFrameCss(info, 'A4');
    expect(css).toContain('@bottom-left');
    expect(css).toContain('GoldVault');
    expect(css).toContain(GOLDVAULT_TAGLINE);
    expect(css).toContain('counter(page)');
    expect(css).toContain('counter(pages)');
    expect(css).toContain('data:image/svg+xml;base64,');
    // In-flow footer is screen-only on paged paper (margin boxes print).
    expect(css).toContain('@media print { .gv-foot { display: none; } }');
    const foot = buildPrintFooter(info, 'A4');
    expect(foot).toContain('<strong>GoldVault</strong>');
    expect(foot).toContain(GOLDVAULT_TAGLINE);
    expect(foot).toContain('<svg');
  });

  it('thermal80: compact in-flow footer, no margin boxes, tight margins', () => {
    const css = printFrameCss(info, 'thermal80');
    expect(css).not.toContain('@bottom-left');
    expect(css).toContain('.gv-foot.gv-thermal');
    expect(buildPrintHeader(info, 'thermal80')).toContain('gv-thermal');
    expect(buildPrintFooter(info, 'thermal80')).toContain('gv-thermal');
    const doc = wrapDocument('<p>body</p>', '', 'thermal80', {
      headerHtml: buildPrintHeader(info, 'thermal80'),
      footerHtml: buildPrintFooter(info, 'thermal80'),
      css,
    });
    expect(doc).toContain('size: 80mm auto; margin: 4mm');
    expect(doc.indexOf('<header class="gv-head')).toBeLessThan(doc.indexOf('<p>body</p>'));
    expect(doc.indexOf('<p>body</p>')).toBeLessThan(doc.indexOf('<footer class="gv-foot'));
  });

  it('wrapDocument without a frame is unchanged (template previews)', () => {
    const doc = wrapDocument('<p>x</p>', '', 'A4');
    expect(doc).not.toContain('gv-head');
    expect(doc).toContain('size: A4; margin: 10mm');
  });
});

describe('frame injection in voucher render', () => {
  const user: any = {
    employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
    deviceId: null, isPlatform: false, roles: ['Manager'],
    rights: ['gold_cast.create'], modules: [], pages: [], totpPending: false,
  };

  function renderDb(paperSize: string, calls: string[]) {
    return {
      withTenant: jest.fn(async (_c: string, fn: any) => fn({
        query: async (sql: string) => {
          const flat = sql.replace(/\s+/g, ' ');
          calls.push(flat);
          if (flat.includes('FROM companies WHERE id')) {
            return { rows: [{ name: 'Gujrat Jewellers', code: 'GJ', tagline: null, receipt_footer: null, software_name: null, address: null, phone: null, email: null, website: null }] };
          }
          if (flat.includes('FROM employees WHERE id')) return { rows: [{ full_name: 'Waqar', designation: 'Manager' }] };
          if (flat.includes('JOIN attachments a')) {
            return { rows: [{ storage_key: 'co-1/logo.png', mime_type: 'image/png' }] };
          }
          if (flat.includes('FROM gold_cast_documents')) {
            return { rows: [{ id: 'doc-1', branch_id: 'br-1', party_id: 'p-1', company_doc_no: 'GC-1', branch_serial_no: 'S-1', doc_date: '2026-12-16', receive_gold: '1.000', converted_gold: '0', posted_gold_delta: '1.000', party_name: 'Ali', branch_name: 'Main Branch', branch_code: 'MB-001', branch_address: '12 Sarafa Bazaar', branch_phone: '0300-1', branch_email: null }] };
          }
          if (flat.includes('FROM gold_cast_lines')) return { rows: [] };
          if (flat.includes('FROM party_balances')) return { rows: [{ gold_balance: '1.000' }] };
          if (flat.includes('FROM print_templates')) {
            // A CUSTOM template with no header/footer of its own.
            return { rows: [{ id: 'tpl-1', name: 'Custom', doc_type: 'gold_cast', paper_size: paperSize, html_body: '<p>CUSTOM BODY {{doc_no}}</p>', css: '', company_id: 'co-1', branch_id: null }] };
          }
          return { rows: [] };
        },
      })),
    };
  }

  it('custom template body is framed: header above, footer below, logo embedded', async () => {
    const calls: string[] = [];
    const storage = { get: jest.fn(async () => Buffer.from([0x89, 0x50, 0x4e, 0x47])) };
    const svc = new PrintingService(renderDb('A5', calls) as any, { log: jest.fn() } as any, storage as any);
    const out: any = await svc.renderVoucher(user, 'gold_cast', 'doc-1');
    expect(out.html).toContain('CUSTOM BODY GC-1');
    expect(out.html.indexOf('<header class="gv-head')).toBeLessThan(out.html.indexOf('CUSTOM BODY'));
    expect(out.html.indexOf('CUSTOM BODY')).toBeLessThan(out.html.indexOf('<footer class="gv-foot'));
    expect(out.html).toContain('Gujrat Jewellers');
    expect(out.html).toContain('Main Branch (MB-001)');
    expect(out.html).toContain('12 Sarafa Bazaar');
    expect(out.html).toContain('src="data:image/png;base64,iVBORw=="');
    expect(out.html).toContain('@bottom-right');
    expect(out.html).toContain('By: Waqar');
    // Logo lookup is tenant-scoped to the caller's own company row.
    const logoQuery = calls.find((c) => c.includes('JOIN attachments a'))!;
    expect(logoQuery).toContain('a.company_id = c.id');
    expect(logoQuery).toContain("a.kind = 'logo'");
  });

  it('thermal80 render: compact frame, no page margin boxes', async () => {
    const calls: string[] = [];
    const svc = new PrintingService(renderDb('thermal80', calls) as any, { log: jest.fn() } as any);
    const out: any = await svc.renderVoucher(user, 'gold_cast', 'doc-1');
    expect(out.html).toContain('size: 80mm auto');
    expect(out.html).toContain('gv-thermal');
    expect(out.html).not.toContain('@bottom-left');
    // No storage injected -> no logo, no broken image.
    expect(out.html).not.toContain('<img');
    expect(out.html).toContain(GOLDVAULT_TAGLINE);
  });
});
