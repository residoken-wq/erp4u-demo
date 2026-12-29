import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPaymentRequestHtml } from '../printPaymentRequestHtml.ts';
import { buildPortalQuotePrintHtml } from '../portalPrintHtml.ts';
import { companyHeaderHtml } from '../print/companyHeaderHtml.ts';
import { renderPrintHtml, retailHidden } from '../print/renderPrintHtml.ts';
import { SYSTEM_TEMPLATES } from '../print/system-templates.ts';

const apiUrl = 'https://api.example.com';
const sampleImage = /director_seal_signature|b2b_header_banner|company_header\.png/;
const company = { COMPANY_NAME: 'Công ty Test 01', COMPANY_ADDRESS: 'Số 1 Đường Test', COMPANY_PHONE: '0900000001' };

test('đề nghị thanh toán: chưa cấu hình thì để trống con dấu, người đề nghị, khách hàng và ngân hàng mẫu', () => {
  const base = { orderCode: 'DH-01', paymentAmount: 1000, mode: 'pdf' as const, apiUrl };
  const html = buildPaymentRequestHtml({
    ...base,
    companyConfig: { ...company, COMPANY_BANK_ACCOUNT: '0000000000', COMPANY_BANK_HOLDER: 'CONG TY SAN XUAT MAU', COMPANY_BANK_NAME: 'Ngân hàng Test' },
  });
  assert.doesNotMatch(html, sampleImage);
  assert.doesNotMatch(html, /class="stamp-img" alt/);
  assert.doesNotMatch(html, /MẪU A|SAN XUAT MAU|0000000000/);
  assert.equal(html.match(/<div class="sig-name"><\/div>/g)?.length, 1);
  const stamped = buildPaymentRequestHtml({ ...base, companyConfig: { ...company, COMPANY_STAMP_IMAGE: '/uploads/dau.png' } });
  assert.match(stamped, /<img src="https:\/\/api\.example\.com\/upload\/files\/dau\.png" class="stamp-img"/);
});

test('báo giá portal: chưa có banner thì in tên công ty dạng chữ', () => {
  const data = { status: 'QUOTATION', order_code: 'DH-01', items: [], company_info: company };
  const html = buildPortalQuotePrintHtml({ apiUrl, origin: 'https://app.example.com', mode: 'standard', data });
  assert.doesNotMatch(html, sampleImage);
  assert.match(html, /<strong style="font-size: 18px;">Công ty Test 01<\/strong>/);
});

test('mẫu in: mọi mẫu hệ thống không có banner vẫn hiện tên công ty đúng một lần ở đầu trang', () => {
  for (const t of SYSTEM_TEMPLATES) {
    for (const hide of [[], retailHidden]) {
      const html = renderPrintHtml(t.schema, { doc_type: 'SALES_INVOICE', order_code: 'DH-01', company_info: company }, { origin: 'https://app.example.com', apiUrl }, { hide: [...hide] });
      assert.doesNotMatch(html, sampleImage, t.id);
      assert.equal(html.match(/<strong>Công ty Test 01<\/strong>/g)?.length, 1, t.id + ' ' + hide.length);
    }
  }
});

test('đầu trang phiếu xuất kho: ưu tiên banner, chưa có thì in thông tin công ty đã escape', () => {
  assert.match(companyHeaderHtml({ ...company, PRINT_HEADER_BANNER: '/uploads/b.png' }, apiUrl), /^<img src="https:\/\/api\.example\.com\/upload\/files\/b\.png"/);
  const text = companyHeaderHtml({ ...company, COMPANY_NAME: 'A <b>' }, apiUrl);
  assert.match(text, /A &lt;b&gt;/);
  assert.match(text, /0900000001/);
  assert.equal(companyHeaderHtml(null, apiUrl), '');
});
