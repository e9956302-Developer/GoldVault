import { PrintingService } from './printing.service';
import { PrintingController } from './printing.controller';
import { GOLDVAULT_TAGLINE } from './print-frame';

/** Paper override (owner, 16 Dec 2026): print popup Thermal (default) +
 *  A5 tabs. ?paper=thermal80|A5|A4 on the voucher render (HTML and PDF)
 *  and printData; template resolution (branch > company > platform) and
 *  print rights unchanged; chosen paper governs @page + professional
 *  frame; a body designed for another paper gets adaptation CSS. */

// Headless Chromium stand-in so the PDF path is exercised end to end:
// captures the HTML handed to the page (which carries the @page size).
jest.mock('puppeteer-core', () => {
  const page = {
    setContent: jest.fn(async (_html: string) => undefined),
    pdf: jest.fn(async () => Buffer.from('%PDF-fake')),
  };
  const browser = { newPage: jest.fn(async () => page), close: jest.fn(async () => undefined) };
  return { launch: jest.fn(async () => browser), __page: page, __browser: browser };
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
const puppeteer: any = require('puppeteer-core');

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
  deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create'], modules: [], pages: [], totpPending: false,
};

function fakeDb(templatePaper: string) {
  const calls: string[] = [];
  return {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn({
      query: async (sql: string) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push(flat);
        if (flat.includes('FROM companies')) {
          return { rows: [{ name: 'Gujrat Jewellers', code: 'GJ', tagline: null, receipt_footer: null, software_name: null, address: null, phone: null, email: null, website: null }] };
        }
        if (flat.includes('FROM employees')) return { rows: [{ full_name: 'Waqar', designation: 'Manager' }] };
        if (flat.includes('FROM gold_cast_documents')) {
          return { rows: [{ id: 'doc-1', branch_id: 'br-1', party_id: 'p-1', company_doc_no: 'GC-1', branch_serial_no: 'S-1', doc_date: '2026-12-16', receive_gold: '1.000', converted_gold: '0', posted_gold_delta: '1.000', party_name: 'Ali', branch_name: 'Main Branch', branch_code: 'MB-001' }] };
        }
        if (flat.includes('FROM gold_cast_lines')) return { rows: [] };
        if (flat.includes('FROM party_balances')) return { rows: [{ gold_balance: '1.000' }] };
        if (flat.includes('FROM print_templates') && flat.includes('branch_id = $2')) {
          return { rows: [{ id: 'tpl-branch', name: 'Branch', doc_type: 'gold_cast', paper_size: templatePaper, html_body: '<p>BODY {{doc_no}}</p>', css: '', company_id: 'co-1', branch_id: 'br-1' }] };
        }
        return { rows: [] };
      },
    })),
  };
}
const svc = (db: any) => new PrintingService(db as any, { log: jest.fn() } as any);

describe('paper override on renderVoucher (A5-designed branch template)', () => {
  it('no override: template paper governs, no adaptation (unchanged behaviour)', async () => {
    const out: any = await svc(fakeDb('A5')).renderVoucher(user, 'gold_cast', 'doc-1');
    expect(out.paperSize).toBe('A5');
    expect(out.templatePaperSize).toBe('A5');
    expect(out.templateId).toBe('tpl-branch');
    expect(out.html).toContain('size: A5; margin: 10mm');
    expect(out.html).not.toContain('gv-paper-adapt');
    expect(out.html).toContain('@bottom-left'); // A5 margin-box footer
  });

  it('thermal80 override: 80mm @page, compact thermal frame, adaptation CSS, same template', async () => {
    const out: any = await svc(fakeDb('A5')).renderVoucher(user, 'gold_cast', 'doc-1', 'thermal80');
    expect(out.paperSize).toBe('thermal80');
    expect(out.templatePaperSize).toBe('A5');
    expect(out.templateId).toBe('tpl-branch'); // resolution unchanged
    expect(out.html).toContain('size: 80mm auto; margin: 4mm');
    expect(out.html).toContain('gv-head gv-thermal'); // compact header/footer
    expect(out.html).not.toContain('@bottom-left'); // no page margin boxes on thermal
    expect(out.html).toContain(GOLDVAULT_TAGLINE);
    expect(out.html).toContain('gv-paper-adaptation: A5 -> thermal80');
    expect(out.html).toContain('gv-adapt-to-thermal80');
    expect(out.html).toContain('BODY GC-1');
  });

  it('A5 override on an A5 template: A5 frame, no adaptation needed', async () => {
    const out: any = await svc(fakeDb('A5')).renderVoucher(user, 'gold_cast', 'doc-1', 'A5');
    expect(out.paperSize).toBe('A5');
    expect(out.html).toContain('size: A5; margin: 10mm');
    expect(out.html).not.toContain('gv-paper-adapt');
    expect(out.html).toContain('@bottom-left');
    expect(out.html).not.toContain('gv-head gv-thermal');
  });

  it('A4 override: A4 @page + margin-box frame, mild adaptation from A5', async () => {
    const out: any = await svc(fakeDb('A5')).renderVoucher(user, 'gold_cast', 'doc-1', 'A4');
    expect(out.paperSize).toBe('A4');
    expect(out.templatePaperSize).toBe('A5');
    expect(out.html).toContain('size: A4; margin: 10mm');
    expect(out.html).toContain('@bottom-left');
    expect(out.html).toContain(GOLDVAULT_TAGLINE);
    expect(out.html).toContain('gv-paper-adaptation: A5 -> A4');
  });

  it('thermal-designed template on A5 override stays readable (adaptation up)', async () => {
    const out: any = await svc(fakeDb('thermal80')).renderVoucher(user, 'gold_cast', 'doc-1', 'A5');
    expect(out.paperSize).toBe('A5');
    expect(out.templatePaperSize).toBe('thermal80');
    expect(out.html).toContain('size: A5; margin: 10mm');
    expect(out.html).toContain('gv-paper-adaptation: thermal80 -> A5');
    expect(out.html).toContain('font-size: 12.5px');
    expect(out.html).not.toContain('gv-head gv-thermal');
  });

  it('override does not widen access: missing print right still refused', async () => {
    const noRight = { ...user, rights: ['expenses.create'] };
    await expect(svc(fakeDb('A5')).renderVoucher(noRight, 'gold_cast', 'doc-1', 'thermal80'))
      .rejects.toThrow(/Missing right/);
  });
});

describe('invalid paper is a 400 before any query', () => {
  it.each(['thermal', 'a5', 'A3', '', '80mm'])('renderVoucher paper=%j', async (paper) => {
    const db = fakeDb('A5');
    const err: any = await svc(db).renderVoucher(user, 'gold_cast', 'doc-1', paper).catch((e) => e);
    expect(err.getStatus()).toBe(400);
    expect(err.message).toMatch(/Invalid paper/);
    expect(db.calls).toHaveLength(0);
  });

  it('printData and renderVoucherPdf reject invalid paper the same way', async () => {
    const db = fakeDb('A5');
    const err1: any = await svc(db).printData(user, 'gold_cast', 'doc-1', 'letter').catch((e) => e);
    expect(err1.getStatus()).toBe(400);
    // PDF: 400 for the paper, not the Chromium-not-configured error.
    const saved = process.env.CHROMIUM_PATH;
    delete process.env.CHROMIUM_PATH;
    try {
      const err2: any = await svc(fakeDb('A5')).renderVoucherPdf(user, 'gold_cast', 'doc-1', 'letter').catch((e) => e);
      expect(err2.getStatus()).toBe(400);
      expect(err2.message).toMatch(/Invalid paper/);
    } finally {
      if (saved !== undefined) process.env.CHROMIUM_PATH = saved;
    }
    expect(db.calls).toHaveLength(0);
  });
});

describe('paper override on printData', () => {
  it('thermal80: effective paper reported, template paper/scope truthful, html adapted', async () => {
    const out: any = await svc(fakeDb('A5')).printData(user, 'gold_cast', 'doc-1', 'thermal80');
    expect(out.paper_size).toBe('thermal80');
    expect(out.template.paper_size).toBe('A5');
    expect(out.template.scope).toBe('branch');
    expect(out.html).toContain('size: 80mm auto');
    expect(out.html).toContain('gv-paper-adaptation: A5 -> thermal80');
    expect(out.html).toContain('gv-head gv-thermal');
  });

  it('no override: paper_size is the template paper', async () => {
    const out: any = await svc(fakeDb('A5')).printData(user, 'gold_cast', 'doc-1');
    expect(out.paper_size).toBe('A5');
    expect(out.html).toContain('size: A5');
    expect(out.html).not.toContain('gv-paper-adapt');
  });
});

describe('paper override on the PDF path (format=pdf)', () => {
  const saved = process.env.CHROMIUM_PATH;
  beforeEach(() => {
    process.env.CHROMIUM_PATH = '/fake/chromium';
    puppeteer.__page.setContent.mockClear();
    puppeteer.__page.pdf.mockClear();
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.CHROMIUM_PATH;
    else process.env.CHROMIUM_PATH = saved;
  });

  it('thermal80 PDF is rendered from 80mm HTML with adaptation', async () => {
    const pdf = await svc(fakeDb('A5')).renderVoucherPdf(user, 'gold_cast', 'doc-1', 'thermal80');
    expect(pdf.toString()).toBe('%PDF-fake');
    const html = puppeteer.__page.setContent.mock.calls[0][0];
    expect(html).toContain('size: 80mm auto; margin: 4mm');
    expect(html).toContain('gv-paper-adaptation: A5 -> thermal80');
    expect(puppeteer.__page.pdf).toHaveBeenCalledWith(expect.objectContaining({ width: '80mm', height: '297mm' }));
  });

  it('A5 PDF is rendered from A5 HTML', async () => {
    await svc(fakeDb('A5')).renderVoucherPdf(user, 'gold_cast', 'doc-1', 'A5');
    const html = puppeteer.__page.setContent.mock.calls[0][0];
    expect(html).toContain('size: A5; margin: 10mm');
    expect(html).not.toContain('gv-paper-adapt');
  });
});

describe('controller forwards ?paper (GET /print/voucher, /print/data)', () => {
  function fakeRes() {
    return { headers: {} as Record<string, string>, body: undefined as any,
      setHeader(k: string, v: string) { this.headers[k] = v; },
      send(b: any) { this.body = b; } };
  }

  it('HTML voucher, PDF voucher and printData all receive the paper', async () => {
    const calls: any[] = [];
    const fakeSvc: any = {
      renderVoucher: jest.fn(async (...a: any[]) => { calls.push(['renderVoucher', ...a.slice(1)]); return { html: '<p>h</p>' }; }),
      renderVoucherPdf: jest.fn(async (...a: any[]) => { calls.push(['renderVoucherPdf', ...a.slice(1)]); return Buffer.from('%PDF'); }),
      printData: jest.fn(async (...a: any[]) => { calls.push(['printData', ...a.slice(1)]); return {}; }),
    };
    const ctl = new PrintingController(fakeSvc);
    const res1: any = fakeRes();
    await ctl.voucher(user, 'gold_cast', 'doc-1', undefined, 'thermal80', res1);
    expect(res1.body).toBe('<p>h</p>');
    const res2: any = fakeRes();
    await ctl.voucher(user, 'gold_cast', 'doc-1', 'pdf', 'A5', res2);
    expect(res2.headers['Content-Type']).toBe('application/pdf');
    await ctl.printData(user, 'gold_cast', 'doc-1', 'A4');
    expect(calls).toEqual([
      ['renderVoucher', 'gold_cast', 'doc-1', 'thermal80'],
      ['renderVoucherPdf', 'gold_cast', 'doc-1', 'A5'],
      ['printData', 'gold_cast', 'doc-1', 'A4'],
    ]);
  });
});
