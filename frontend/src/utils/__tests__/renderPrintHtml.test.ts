import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderPrintHtml, papers, retailHidden } from '../print/renderPrintHtml.ts';
import { SYSTEM_TEMPLATES } from '../print/system-templates.ts';
import { numberToWords } from '../numberToWords.ts';
import { qrSvgDataUrl } from '../qr/qrEncoder.ts';

const base = SYSTEM_TEMPLATES[0].schema;
const counter = { posCounter: { timestamp: '24/12/2026 14:30' } };
const receipt = {
  doc_type: 'POS_RECEIPT', order_code: 'DEMO-01', total_amount: 123000,
  paid_amount: 123000, tendered_amount: '150000', change_amount: '27000',
  company_info: { COMPANY_BANK_NAME: 'Vietcombank', COMPANY_BANK_ACCOUNT: '123456789' },
};

test('counter K80 keeps return QR and change after full payment without requesting payment again', () => {
  const schema = SYSTEM_TEMPLATES.find(t => t.id === 'system:k80-receipt')!.schema;
  const html = renderPrintHtml(schema, receipt, {}, counter);
  assert.ok(html.includes(counter.posCounter.timestamp));
  assert.match(html, /Tiền khách đưa<\/span><b>150\.000 ₫/);
  assert.match(html, /Tiền thừa<\/span><b>27\.000 ₫/);
  assert.match(html, /Đã thanh toán đủ/);
  assert.ok(html.includes(qrSvgDataUrl('ERP4U:POS:V1:DEMO-01')));
  assert.equal(html.match(/data:image\/svg/g)?.length, 1);
  const partial = renderPrintHtml(schema, { ...receipt, paid_amount: 100000, change_amount: 0 }, {}, counter);
  assert.match(partial, /Quét VietQR: 23\.000/);
  assert.equal(partial.match(/data:image\/svg/g)?.length, 2);
  assert.doesNotMatch(partial, /Tiền thừa|Đã thanh toán đủ/);
});

test('pending transfer prints actual cash and change without asking for another transfer', () => {
  const schema = SYSTEM_TEMPLATES.find(t => t.id === 'system:k80-receipt')!.schema;
  const html = renderPrintHtml(schema, { ...receipt, pending_transfer_amount: 40000, paid_amount: 83000 }, {}, counter);
  assert.match(html, /Chuyển khoản: chờ kế toán xác nhận/);
  assert.match(html, /Tiền khách đưa<\/span><b>110\.000 ₫/);
  assert.match(html, /Tiền thừa<\/span><b>27\.000 ₫/);
  assert.doesNotMatch(html, /Đã thanh toán đủ|Quét VietQR/);
  assert.ok(html.includes(qrSvgDataUrl('ERP4U:POS:V1:DEMO-01')));
});

test('custom K57 without totals still prints counter details only at POS', () => {
  const schema = { ...base, paper: 'K57' as const, rows: [{ id: 'r', columns: [{
    id: 'c', span: 12, blocks: [{ id: 'b', type: 'text' as const, props: { content: 'Demo {{order.order_code}}' } }],
  }] }] };
  const html = renderPrintHtml(schema, receipt, {}, counter);
  assert.match(html, /size: 57mm/);
  assert.match(html, /Demo DEMO-01/);
  assert.match(html, /Tiền thừa/);
  assert.match(html, /Quét mã để tra biên nhận/);
  assert.doesNotMatch(renderPrintHtml(schema, receipt), /Tiền thừa|data:image\/svg/);
  assert.doesNotMatch(renderPrintHtml(schema, { ...receipt, doc_type: 'SALES_INVOICE' }, {}, counter), /Tiền thừa|data:image\/svg/);
});
const data = {
  status: 'QUOTATION', customer_name: '<script>alert(1)</script>', order_code: 'DEMO',
  total_amount: 123000, items: [{ product_name_real: '<script>', quantity: 1, unit_price: 123000 }],
};

test('renders escaped variables, Vietnamese totals, brand and safe text only', () => {
  const html = renderPrintHtml({ ...base, rows: [...base.rows, {
    id: 'r', columns: [{ id: 'c', span: 12, blocks: [
      { id: 't', type: 'text', props: { content: '<script>{{customer.name}} {{unknown.demo}} {{order.total_in_words}}' } },
      { id: 'i', type: 'image', props: { url: 'https://example.com/unsafe', width_mm: 20 } },
      { id: 'p', type: 'image', props: { url: '/api/files/tenant_a/private.png', width_mm: 20 } },
    ] }],
  }] }, data, { print_footer_note: '<script>', print_primary_color: '#115599' });
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('example.com/unsafe'));
  assert.ok(!html.includes('/api/files/'));
  assert.ok(html.includes('&lt;script&gt;&lt;script&gt;'));
  assert.ok(html.includes('{{unknown.demo}}'));
  assert.ok(html.includes(numberToWords(123000)));
  assert.ok(html.includes('123.000'));
  assert.ok(html.includes('#115599'));
  assert.ok(html.includes('display:table-header-group'));
  assert.ok(html.includes('break-inside: avoid'));
});

test('all paper sizes, including stacked thermal columns', () => {
  const sizes = ['A4 portrait', 'A4 landscape', 'A5 portrait', 'A5 landscape', '80mm 297mm', '57mm 297mm'];
  (Object.keys(papers) as Array<keyof typeof papers>).forEach((paper, i) => {
    const html = renderPrintHtml({ ...base, paper }, data, {});
    assert.ok(html.includes('@page { size: ' + sizes[i]));
    assert.equal(html.includes('class="columns"'), !paper.startsWith('K'));
  });
});

test('prints a deposit QR, hides it after payment and preserves the branded footer', () => {
  const order = { ...data, status: 'CONFIRMED', uuid: 'demo', deposit_amount: 25000, company_info: {
    COMPANY_BANK_NAME: 'Vietcombank', COMPANY_BANK_ACCOUNT: '123456789',
    PRINT_CUSTOM_NOTE_FOOTER: 'Demo <footer>', PRINT_HEADER_BANNER: '/uploads/demo.png',
  } };
  for (const { schema } of SYSTEM_TEMPLATES) {
    for (const quote of [{ status: 'QUOTATION' }, { doc_type: 'QUOTATION' }, { status: 'QUOTATION', doc_type: 'POS_RECEIPT' }]) {
      const html = renderPrintHtml(schema, { ...order, ...quote });
      assert.doesNotMatch(html, /class="payment"|data:image\/svg|Quét VietQR|123456789/);
    }
    assert.match(renderPrintHtml(schema, order), /class="payment"/);
  }
  const html = renderPrintHtml(base, order, { origin: 'https://example.com' });
  assert.ok(html.includes('data:image/svg+xml'));
  assert.ok(html.includes('Quét VietQR: 25.000'));
  assert.ok(html.includes('Demo &lt;footer&gt;'));
  assert.ok(html.includes('https://example.com/portal/quote/demo'));
  assert.ok(html.includes('/uploads/demo.png'));
  assert.ok(!renderPrintHtml(base, { ...order, paid_amount: 123000 }).includes('data:image/svg+xml'));
});

test('retail printing omits both parties and signatures while keeping items and totals', () => {
  for (const { schema } of SYSTEM_TEMPLATES.slice(0, 2)) {
    const normal = renderPrintHtml(schema, data);
    const retail = renderPrintHtml(schema, data, {}, { hide: retailHidden });
    assert.equal(normal.match(/<article>/g)?.length, 2);
    assert.match(normal, /Ký, ghi rõ họ tên/);
    assert.doesNotMatch(retail, /<article>|Ký, ghi rõ họ tên/);
    assert.match(retail, /<table>/);
    assert.match(retail, /class="sum total"/);
  }
});

test('hides empty bank block and does not print -0 discount', () => {
  const html = renderPrintHtml(base, { ...data, discount_rate: 0 }, {});
  assert.ok(!html.includes('STK:'));
  assert.ok(!/>-0</.test(html));
});

test('formats order_date in Vietnam timezone regardless of TZ and keeps empty date empty', () => {
  const prevTz = process.env.TZ;
  try {
    for (const tz of ['UTC', 'Asia/Ho_Chi_Minh']) {
      process.env.TZ = tz;
      for (const order_date of ['2026-12-29T17:00:00.000Z', '2026-12-30T00:00:00.000Z', '2026-12-30']) {
        const html = renderPrintHtml(base, { ...data, order_date }, {});
        assert.ok(html.includes('30/12/2026'), `tz=${tz}, order_date=${order_date}: expected 30/12/2026`);
      }
      const emptyHtml = renderPrintHtml(base, { ...data, order_date: '' }, {});
      assert.doesNotMatch(emptyHtml, /<b>DEMO<\/b> · -/);
    }
  } finally {
    if (prevTz === undefined) delete process.env.TZ;
    else process.env.TZ = prevTz;
  }
});
