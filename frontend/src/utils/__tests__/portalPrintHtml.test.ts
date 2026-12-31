import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { buildVietQRImageSrc } from '../companyBankHelper.ts';
import {
  buildPortalPurchasePrintHtml,
  buildPortalQuotePrintHtml,
  sanitizeCssColor,
  sanitizePrintImageUrl,
} from '../portalPrintHtml.ts';
import { buildPaymentRequestHtml } from '../printPaymentRequestHtml.ts';
import { buildPOPrintHtml } from '../printPurchasingTemplate.ts';

const XSS_IMG = '<img src=x onerror=alert(1)>';
const XSS_SCRIPT = '<script>alert("xss")</script>';

const savedGlobals = {
  window: (globalThis as any).window,
  document: (globalThis as any).document,
  Node: (globalThis as any).Node,
};

function assertNoInjectedXssDom(html: string, label: string) {
  assert.ok(!html.includes('<img src=x'), `${label}: vẫn còn thẻ <img src=x chưa escape`);
  assert.ok(!html.includes(XSS_SCRIPT), `${label}: vẫn còn thẻ <script> chưa escape`);
  const parsed = new JSDOM(html);
  const { document } = parsed.window;
  for (const script of Array.from(document.querySelectorAll('script'))) {
    assert.ok(!script.textContent?.includes('alert('), `${label}: phát hiện script inject thực thi được`);
  }
  for (const el of Array.from(document.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) {
        assert.ok(!attr.value.includes('alert('), `${label}: phát hiện attribute ${attr.name} inject`);
      }
      if (attr.name.toLowerCase() === 'src' || attr.name.toLowerCase() === 'href') {
        assert.ok(!/^\s*javascript:/i.test(attr.value), `${label}: phát hiện URL javascript: ở ${attr.name}`);
      }
    }
  }
}

describe('portalPrintHtml & print template escaping', () => {
  before(() => {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).Node = dom.window.Node;
  });

  after(() => {
    for (const k of ['window', 'document', 'Node'] as const) {
      if (savedGlobals[k] === undefined) delete (globalThis as any)[k];
      else (globalThis as any)[k] = savedGlobals[k];
    }
  });

  it('sanitizePrintImageUrl chỉ chấp nhận http(s), /uploads/ và data:image/', () => {
    assert.equal(sanitizePrintImageUrl('https://example.com/a.png'), 'https://example.com/a.png');
    assert.equal(sanitizePrintImageUrl('http://example.com/a.png'), 'http://example.com/a.png');
    assert.equal(
      sanitizePrintImageUrl('/uploads/seal.png', { apiUrl: 'https://api.example.com', uploadsMode: 'api' }),
      'https://api.example.com/upload/files/seal.png',
    );
    assert.equal(
      sanitizePrintImageUrl('/uploads/item.png', { origin: 'https://app.example.com', uploadsMode: 'origin' }),
      'https://app.example.com/uploads/item.png',
    );
    assert.equal(sanitizePrintImageUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');

    assert.equal(sanitizePrintImageUrl('javascript:alert(1)'), '');
    assert.equal(sanitizePrintImageUrl('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(sanitizePrintImageUrl('vbscript:msgbox(1)'), '');
    assert.equal(sanitizePrintImageUrl('/etc/passwd'), '');
  });

  it('sanitizeCssColor từ chối chuỗi chèn CSS/HTML', () => {
    assert.equal(sanitizeCssColor('#123abc'), '#123abc');
    assert.equal(sanitizeCssColor('navy'), 'navy');
    assert.equal(sanitizeCssColor('red;}</style><script>alert(1)</script>'), '#0050b3');
  });

  it('B2B chỉ in liên hệ công ty kể cả khi nhận dữ liệu nhân viên cũ', () => {
    const html = buildPortalQuotePrintHtml({
      apiUrl: 'https://api.example.com', origin: 'https://app.example.com', mode: 'b2b_no_total',
      data: {
        status: 'QUOTATION', items: [],
        assigned_to: { full_name: 'Nhân viên Test 01', phone: '0900000000', email: 'nv.test@example.com' },
        company_info: { COMPANY_PHONE: '0900000001', COMPANY_EMAIL: 'demo@example.com' },
      },
    });
    assert.ok(html.includes('Nhân viên Test 01'));
    assert.ok(html.includes('0900000001') && html.includes('demo@example.com'));
    assert.ok(!html.includes('0900000000') && !html.includes('nv.test@example.com'));
  });

  it('Portal Quote A4 vô hiệu hoá XSS trong thông tin khách, sản phẩm, điều khoản và URL ảnh', () => {
    const html = buildPortalQuotePrintHtml({
      apiUrl: 'https://api.example.com',
      origin: 'https://app.example.com',
      mode: 'standard',
      data: {
        uuid: 'u1"><script>alert(1)</script>',
        status: 'CONFIRMED',
        order_code: `DH01${XSS_SCRIPT}`,
        order_date: '2026-12-20',
        print_primary_color: 'red;}</style><script>alert(9)</script>',
        print_header_banner: 'javascript:alert(1)',
        company_stamp_image: 'data:text/html,<script>alert(2)</script>',
        print_footer_note: `Ghi chú chân trang ${XSS_IMG}`,
        note: `Ghi chú đơn ${XSS_SCRIPT}`,
        terms_content: `Điều khoản 1\n${XSS_IMG}`,
        customer: {
          name: `Khách hàng Demo 01 ${XSS_IMG}`,
          phone: '0900000001',
          address: `123 Đường A ${XSS_SCRIPT}`,
          tax_code: `0101234567${XSS_IMG}`,
        },
        company_info: {
          COMPANY_NAME: `Công ty Demo ${XSS_SCRIPT}`,
          COMPANY_ADDRESS: `Địa chỉ CT ${XSS_IMG}`,
          COMPANY_BANK_NAME: 'Vietcombank',
          COMPANY_BANK_ACCOUNT: '0123456789',
          COMPANY_BANK_HOLDER: `Chủ TK ${XSS_IMG}`,
        },
        items: [
          {
            sku: `SP01${XSS_IMG}`,
            image_url: 'javascript:alert(3)',
            vat_content: `Tên VAT ${XSS_SCRIPT}`,
            customer_note: `Ghi chú SP ${XSS_IMG}`,
            variant_color: `Đỏ ${XSS_IMG}`,
            quantity: 2,
            unit_price: 50000,
            subtotal: 100000,
            product: {
              name: `Sản phẩm A ${XSS_IMG}`,
              unit: `Cái${XSS_SCRIPT}`,
              customer_description: `<p><b>Mô tả đẹp</b></p><img src=x onerror=alert(1)>${XSS_SCRIPT}`,
            },
          },
        ],
      },
    });

    assertNoInjectedXssDom(html, 'Portal Quote A4');
    assert.ok(html.includes('>Sản phẩm A &lt;img'));
    assert.ok(!html.includes('Tên VAT'));
    assert.ok(!html.includes('javascript:alert('), 'URL javascript: phải bị bỏ');
    assert.ok(!html.includes('data:text/html'), 'URL data:text/html phải bị bỏ');
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(html.includes('<b>Mô tả đẹp</b>'), 'HTML giàu định dạng hợp lệ trong mô tả vẫn giữ được');
    assert.ok(html.includes('color: #0050b3;'), 'Fallback màu hợp lệ được áp dụng');
  });

  it('Portal Quote POS thoát dữ liệu khách và sản phẩm', () => {
    const html = buildPortalQuotePrintHtml({
      apiUrl: 'https://api.example.com',
      origin: 'https://app.example.com',
      mode: 'pos',
      data: {
        order_code: `POS01${XSS_IMG}`,
        customer_name: `Khách hàng Demo 01 ${XSS_SCRIPT}`,
        company_info: { COMPANY_NAME: `Shop ${XSS_IMG}` },
        items: [
          {
            sku: 'SP1',
            product_name_real: ' - ',
            product: { name: 'Áo Demo' },
            vat_content: 'Tên VAT',
            quantity: 1,
            unit_price: 100000,
            subtotal: 100000,
          },
        ],
      },
    });

    assertNoInjectedXssDom(html, 'Portal Quote POS');
    assert.ok(html.includes('>Áo Demo</div>'));
    assert.ok(!html.includes('Tên VAT'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  });

  it('không in ghi chú nội bộ của dòng PO', () => {
    const items = [{ description: 'Demo', quantity: 1, unit_price: 10, staff_note: 'Demo staff only' }];
    const po = { items, supplier: { po_template: '{{itemsTable}}' } };
    for (const template of ['STANDARD', 'OUTSOURCING', 'CARA', 'HQ', 'TV', 'SUPPLIER_TEMPLATE']) {
      assert.doesNotMatch(buildPOPrintHtml(po, items, template, true, {}), /staff_note|Demo staff only/);
    }
    for (const mode of ['full', 'no-price'] as const) {
      assert.doesNotMatch(buildPortalPurchasePrintHtml(po, mode), /staff_note|Demo staff only/);
    }
  });

  it('hiển thị các khoản của đơn trên các mẫu cổng có giá', () => {
    const po = { items: [{ subtotal: 100, quantity: 1, unit_price: 100 }], total_amount: '108',
      supplier: { po_template: '{{itemsTable}}' } };
    for (const html of [
      buildPortalPurchasePrintHtml(po, 'full'),
      buildPOPrintHtml(po, [], 'STANDARD', true, {}, true),
      buildPOPrintHtml(po, [], 'OUTSOURCING', true, {}, true),
    ]) {
      assert.match(html, /Cộng tiền hàng.*100.*Thuế\/khác.*8 ₫.*Tổng đơn.*108 ₫/s);
    }
    assert.doesNotMatch(buildPortalPurchasePrintHtml(po, 'no-price'), /Cộng tiền hàng|Thuế\/khác|Tổng đơn/);
    assert.doesNotMatch(buildPOPrintHtml(po, [], 'OUTSOURCING', false, {}, true), /Cộng tiền hàng|Thuế\/khác|Tổng đơn/);
  });

  it('Portal Purchase sanitize mẫu PO và escape dữ liệu đơn/sản phẩm', () => {
    const html = buildPortalPurchasePrintHtml(
      {
        po_code: `PO-01${XSS_SCRIPT}`,
        created_at: '2026-12-20',
        total_amount: 200000,
        supplier: {
          name: `NCC Demo $& ${XSS_IMG}`,
          po_template: `<div onclick="alert(1)"><h3>{{poCode}}</h3><p>{{supplierName}}</p>{{itemsTable}}</div>${XSS_SCRIPT}`,
        },
        items: [
          {
            description: `Vải cotton ${XSS_IMG}`,
            quantity: 10,
            unit_price: 20000,
            subtotal: 200000,
            product: {
              name: `Sản phẩm ${XSS_SCRIPT}`,
              processing_description: `May kỹ ${XSS_IMG}`,
              unit: `Mét${XSS_IMG}`,
            },
          },
        ],
      },
      'full',
    );

    assertNoInjectedXssDom(html, 'Portal Purchase');
    assert.ok(!html.includes('onclick="alert(1)"'));
    assert.ok(html.includes('NCC Demo $&amp; &lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(html.includes('Vải cotton &lt;img src=x onerror=alert(1)&gt;'));
  });

  it('buildPaymentRequestHtml escape dữ liệu và kiểm tra ảnh con dấu', () => {
    const html = buildPaymentRequestHtml({
      orderCode: `DH99${XSS_IMG}`,
      customerName: `Khách hàng Demo 01 ${XSS_SCRIPT}`,
      requesterName: `Nhân viên Demo ${XSS_IMG}`,
      paymentAmount: 500000,
      paymentNote: `Đặt cọc ${XSS_SCRIPT}`,
      mode: 'pdf',
      apiUrl: 'https://api.example.com',
      companyConfig: {
        COMPANY_NAME: `Công ty Demo ${XSS_SCRIPT}`,
        COMPANY_ADDRESS: `ĐC ${XSS_IMG}`,
        COMPANY_REPRESENTATIVE: `GĐ ${XSS_IMG}`,
        COMPANY_BANK_NAME: `VCB ${XSS_IMG}`,
        COMPANY_BANK_ACCOUNT: `001122${XSS_SCRIPT}`,
        COMPANY_BANK_HOLDER: `CTY ${XSS_IMG}`,
        COMPANY_STAMP_IMAGE: 'javascript:alert(1)',
      },
    });

    assertNoInjectedXssDom(html, 'PaymentRequest');
    assert.ok(!html.includes('javascript:alert(1)'));
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  });

  it('buildPOPrintHtml escape dữ liệu cho cả mẫu bảng và SUPPLIER_TEMPLATE', () => {
    const basePO = {
      po_code: `PO-88${XSS_IMG}`,
      total_amount: 100000,
      note: `Ghi chú ${XSS_SCRIPT}`,
      supplier: {
        name: `NCC Test ${XSS_IMG}`,
        po_template: `<p>{{supplierName}}</p>{{itemsTable}}${XSS_SCRIPT}`,
      },
      items: [
        {
          description: `Hàng A ${XSS_IMG}`,
          quantity: 5,
          unit_price: 20000,
          subtotal: 100000,
          note: `Note ${XSS_SCRIPT}`,
          product: { sku: `SKU1${XSS_IMG}`, name: `Tên SP ${XSS_SCRIPT}` },
        },
      ],
    };

    for (const tpl of ['STANDARD', 'OUTSOURCING', 'CARA', 'TV', 'SUPPLIER_TEMPLATE']) {
      const html = buildPOPrintHtml(
        basePO,
        [{ po_form_code: `F1${XSS_IMG}`, material_name: `Vải ${XSS_SCRIPT}`, note: XSS_IMG }],
        tpl,
        true,
        { COMPANY_NAME: `CTY ${XSS_SCRIPT}`, COMPANY_ADDRESS: `ĐC ${XSS_IMG}` },
      );
      assertNoInjectedXssDom(html, `PO template ${tpl}`);
    }
  });

  it('buildPortalQuotePrintHtml dùng số còn phải trả cho QR và ẩn QR khi còn <= 0', () => {
    const bank = {
      COMPANY_BANK_NAME: 'Vietcombank',
      COMPANY_BANK_ACCOUNT: '0123456789',
      COMPANY_BANK_HOLDER: 'CONG TY DEMO',
    };
    const baseOrder = {
      status: 'CONFIRMED',
      order_code: 'POS-99',
      total_amount: 100000,
      company_info: bank,
      items: [{ sku: 'SP1', product: { name: 'Áo Demo' }, quantity: 1, unit_price: 100000, subtotal: 100000 }],
    };

    const expectedRemainingQr = buildVietQRImageSrc('VCB', '0123456789', { amount: 40000, addInfo: 'POS-99' })!;
    const totalQr = buildVietQRImageSrc('VCB', '0123456789', { amount: 100000, addInfo: 'POS-99' })!;

    for (const mode of ['pos', 'standard'] as const) {
      const partialHtml = buildPortalQuotePrintHtml({
        apiUrl: 'https://api.example.com',
        origin: 'https://app.example.com',
        mode,
        data: { ...baseOrder, paid_amount: 60000 },
      });
      assert.ok(partialHtml.includes(expectedRemainingQr), `${mode}: phải dùng số còn lại (40.000) cho QR`);
      assert.ok(!partialHtml.includes(totalQr), `${mode}: không được dùng tổng đơn (100.000) cho QR`);

      const paidHtml = buildPortalQuotePrintHtml({
        apiUrl: 'https://api.example.com',
        origin: 'https://app.example.com',
        mode,
        data: { ...baseOrder, paid_amount: 100000 },
      });
      assert.ok(!paidHtml.includes('data:image/svg+xml'), `${mode}: đã thu đủ (remaining = 0) không được vẽ QR`);

      const overpaidHtml = buildPortalQuotePrintHtml({
        apiUrl: 'https://api.example.com',
        origin: 'https://app.example.com',
        mode,
        data: { ...baseOrder, paid_amount: 120000 },
      });
      assert.ok(!overpaidHtml.includes('data:image/svg+xml'), `${mode}: thu dư (remaining <= 0) không được vẽ QR`);
    }
  });

  it('buildPortalQuotePrintHtml dùng tiền đặt cọc cho QR khi deposit_amount > 0 và paid_amount = 0; ẩn QR khi đã cọc >= tổng', () => {
    const bank = {
      COMPANY_BANK_NAME: 'Vietcombank',
      COMPANY_BANK_ACCOUNT: '0123456789',
      COMPANY_BANK_HOLDER: 'CONG TY DEMO',
    };
    const baseOrder = {
      status: 'CONFIRMED',
      order_code: 'POS-DEPOSIT-01',
      customer_name: 'Khách hàng Test 01',
      customer: { name: 'Khách hàng Test 01', phone: '0900000001' },
      total_amount: 100000,
      company_info: bank,
      items: [{ sku: 'SP1', product: { name: 'Áo Demo' }, quantity: 1, unit_price: 100000, subtotal: 100000 }],
    };

    const expectedDepositQr = buildVietQRImageSrc('VCB', '0123456789', { amount: 30000, addInfo: 'POS-DEPOSIT-01' })!;
    const totalQr = buildVietQRImageSrc('VCB', '0123456789', { amount: 100000, addInfo: 'POS-DEPOSIT-01' })!;

    for (const mode of ['pos', 'standard'] as const) {
      const depositHtml = buildPortalQuotePrintHtml({
        apiUrl: 'https://api.example.com',
        origin: 'https://app.example.com',
        mode,
        data: { ...baseOrder, deposit_amount: 30000, deposit_percent: 30, paid_amount: 0 },
      });
      assert.ok(depositHtml.includes(expectedDepositQr), `${mode}: phải dùng tiền cọc (30.000) cho QR khi paid_amount = 0`);
      assert.ok(!depositHtml.includes(totalQr), `${mode}: không được dùng tổng đơn (100.000) cho QR khi có deposit_amount`);
      if (mode === 'standard') {
        assert.ok(depositHtml.includes('Cần đặt cọc (30%)'), 'standard: phải hiển thị nhãn Cần đặt cọc');
        assert.ok(depositHtml.includes('30.000 ₫'), 'standard: phải hiển thị số tiền cần đặt cọc');
        assert.ok(depositHtml.includes('Cần thanh toán') && depositHtml.includes('100.000 ₫'), 'standard: nhãn Cần thanh toán hiển thị đúng remaining (total - paid_amount)');
      }

      for (const fullDeposit of [100000, 120000]) {
        const fullDepositedHtml = buildPortalQuotePrintHtml({
          apiUrl: 'https://api.example.com',
          origin: 'https://app.example.com',
          mode,
          data: { ...baseOrder, deposit_amount: fullDeposit, paid_amount: fullDeposit },
        });
        assert.ok(!fullDepositedHtml.includes('data:image/svg+xml'), `${mode}: đã cọc >= tổng (${fullDeposit}) không được vẽ QR`);
      }
    }
  });

  it('in ngày trên Portal Quote/POS/Purchase và PO theo giờ Việt Nam dù TZ=UTC', () => {
    const prevTz = process.env.TZ;
    try {
      for (const tz of ['UTC', 'Asia/Ho_Chi_Minh']) {
        process.env.TZ = tz;
        for (const dt of ['2026-12-29T17:00:00.000Z', '2026-12-30T00:00:00.000Z', '2026-12-30']) {
          const standardHtml = buildPortalQuotePrintHtml({
            apiUrl: 'https://api.example.com',
            origin: 'https://app.example.com',
            mode: 'standard',
            data: { status: 'QUOTATION', order_code: 'BG-01', order_date: dt, items: [] },
          });
          assert.ok(standardHtml.includes('Ngày 30 tháng 12 năm 2026'), `standard tz=${tz} dt=${dt}`);

          const posHtml = buildPortalQuotePrintHtml({
            apiUrl: 'https://api.example.com',
            origin: 'https://app.example.com',
            mode: 'pos',
            data: { status: 'CONFIRMED', order_code: 'POS-01', order_date: dt, items: [] },
          });
          assert.ok(posHtml.includes('30/12/2026'), `pos tz=${tz} dt=${dt}`);

          const portalPoHtml = buildPortalPurchasePrintHtml({
            po_code: 'PO-01',
            created_at: dt,
            supplier: { name: 'NCC Demo', po_template: '<p>{{date}}</p>{{itemsTable}}' },
            items: [],
          }, 'full');
          assert.ok(portalPoHtml.includes('30/12/2026'), `portal PO tz=${tz} dt=${dt}`);

          const poHtml = buildPOPrintHtml(
            { po_code: 'PO-02', expected_delivery_date: dt, total_amount: 0, items: [] },
            [],
            'STANDARD',
            true,
            { COMPANY_NAME: 'CTY Demo' },
          );
          assert.ok(poHtml.includes('30/12/2026'), `print PO tz=${tz} dt=${dt}`);
        }
        const emptyDeliveryPoHtml = buildPOPrintHtml(
          { po_code: 'PO-03', expected_delivery_date: '', total_amount: 0, items: [] },
          [],
          'STANDARD',
          true,
          { COMPANY_NAME: 'CTY Demo' },
        );
        assert.ok(emptyDeliveryPoHtml.includes('<b>Ngày giao hàng:</b> -'));
      }
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });
});
