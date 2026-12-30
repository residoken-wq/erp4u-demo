import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    filterVisiblePortalPayments,
    isReturnedPortalPayment,
    isValidPortalContactFormat,
    needsStaffConfirmation,
    portalPaymentStatusLabel,
    portalProductName,
    portalStatus,
    resolvePortalPaymentState,
} from '../portalQuote.ts';
import { buildPortalQuotePrintHtml } from '../portalPrintHtml.ts';
import { renderPrintHtml } from '../print/renderPrintHtml.ts';
import { SYSTEM_TEMPLATES } from '../print/system-templates.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

test('Chỉ yêu cầu nhân viên xác nhận khi báo giá bán được đánh dấu thiếu liên hệ', () => {
    assert.equal(needsStaffConfirmation({ has_verification_contact: false }), true);
    assert.equal(needsStaffConfirmation({ has_verification_contact: true }), false);
    assert.equal(needsStaffConfirmation({ is_design_order: true, has_verification_contact: false }), false);
    assert.equal(needsStaffConfirmation({}), false);
});

test('Tên sản phẩm ưu tiên tên trên báo giá rồi đến danh mục khi thiếu nội dung VAT', () => {
    const item = { product: { name: 'Sản phẩm Demo' }, sku: 'DEMO' };
    assert.equal(portalProductName(item), 'Sản phẩm Demo');
    assert.equal(portalProductName({ ...item, product_name_real: ' Tên đã lưu ', vat_content: 'Khác' }), 'Tên đã lưu');
    assert.equal(portalProductName({ ...item, product_name_real: '-' }), 'Sản phẩm Demo');
    assert.equal(portalProductName({ vat_content: ' Tên hóa đơn ', sku: 'DEMO' }), 'Tên hóa đơn');
    assert.equal(portalProductName({ vat_content: ' ', sku: 'DEMO' }), 'DEMO');
    assert.equal(portalProductName({}), 'Chưa có tên sản phẩm');
});

test('Phân biệt phản hồi vừa gửi với trạng thái đơn khi mở lại liên kết', () => {
    assert.equal(portalStatus('QUOTATION'), 'Chờ bạn xác nhận');
    assert.equal(portalStatus('SO_PENDING', 'ACCEPT'), 'Đã xác nhận');
    assert.equal(portalStatus('SO_CONFIRMED'), 'Đã xác nhận');
    assert.equal(portalStatus('SO_PENDING'), 'Đã chuyển thành đơn');
    assert.equal(portalStatus('CANCELLED', 'REJECT'), 'Đã từ chối');
    assert.equal(portalStatus('CANCELLED'), 'Đã hủy');
    assert.equal(portalStatus('DELIVERED', 'ACCEPT'), 'Đã giao hàng');
});

test('Trạng thái đơn thiết kế sau khi phản hồi và mở lại Portal', () => {
    assert.equal(portalStatus('CUSTOMER_REVIEWING'), 'Chờ bạn duyệt thiết kế');
    assert.equal(portalStatus('CUSTOMER_APPROVED'), 'Đã duyệt thiết kế');
    assert.equal(portalStatus('DESIGNING', 'REJECT'), 'Đang thiết kế');
    assert.equal(portalStatus('DESIGNING'), 'Đang thiết kế');
});

test('Kiểm tra định dạng SĐT hoặc email ở client không cần dữ liệu khách', () => {
    assert.equal(isValidPortalContactFormat('0900000001'), true);
    assert.equal(isValidPortalContactFormat('+84 900-000-001'), true);
    assert.equal(isValidPortalContactFormat('0900.000.001'), true);
    assert.equal(isValidPortalContactFormat('buyer@example.com'), true);
    assert.equal(isValidPortalContactFormat('  Buyer@Example.COM '), true);

    assert.equal(isValidPortalContactFormat(''), false);
    assert.equal(isValidPortalContactFormat('   '), false);
    assert.equal(isValidPortalContactFormat('---'), false);
    assert.equal(isValidPortalContactFormat('12345'), false);
    assert.equal(isValidPortalContactFormat('khong-hop-le'), false);
    assert.equal(isValidPortalContactFormat('buyer@'), false);
    assert.equal(isValidPortalContactFormat('@example.com'), false);
});

test('Cổng khách hàng: lọc khoản thu bị trả lại, gắn nhãn Đang chờ xác nhận và tính số tiền QR đúng', () => {
    assert.equal(isReturnedPortalPayment({ status: 'DRAFT', payment_return_reason: 'Sai số' }), true);
    assert.equal(isReturnedPortalPayment({ status: 'DRAFT', payment_return_reason: '   ' }), false);
    assert.equal(isReturnedPortalPayment({ status: 'DRAFT', payment_return_reason: null }), false);
    assert.equal(isReturnedPortalPayment({ status: 'COMPLETED', payment_return_reason: 'X' }), false);

    assert.equal(portalPaymentStatusLabel({ status: 'DRAFT', type: 'INCOME' }), 'Đang chờ xác nhận');
    assert.equal(portalPaymentStatusLabel({ status: 'COMPLETED', type: 'INCOME' }), 'Đã thu');
    assert.equal(portalPaymentStatusLabel({ status: 'COMPLETED', type: 'EXPENSE' }), 'Đã hoàn');

    const payments = [
        { id: 1, status: 'COMPLETED', type: 'INCOME', amount: 200000 },
        { id: 2, status: 'DRAFT', type: 'INCOME', amount: 300000, payment_return_reason: null },
        { id: 3, status: 'DRAFT', type: 'INCOME', amount: 400000, payment_return_reason: 'Chưa nhận tiền' },
    ];
    assert.deepEqual(filterVisiblePortalPayments(payments).map(p => p.id), [1, 2]);

    const partial = resolvePortalPaymentState({
        total_amount: 1000000,
        paid_amount: 200000,
        deposit_amount: 300000,
        payments,
    });
    assert.equal(partial.remaining, 800000);
    assert.equal(partial.pendingAmount, 300000);
    assert.equal(partial.payableAfterPending, 500000);
    assert.equal(partial.qrAmount, 500000);

    const coveredByPending = resolvePortalPaymentState({
        total_amount: 1000000,
        paid_amount: 200000,
        payments: [
            { id: 1, status: 'COMPLETED', type: 'INCOME', amount: 200000 },
            { id: 2, status: 'DRAFT', type: 'INCOME', amount: 900000 },
        ],
    });
    assert.equal(coveredByPending.payableAfterPending, 0);
    assert.equal(coveredByPending.qrAmount, 0);

    const noPendingDeposit = resolvePortalPaymentState({
        total_amount: 1000000,
        paid_amount: 0,
        deposit_amount: 300000,
        payments: [],
    });
    assert.equal(noPendingDeposit.qrAmount, 300000);
});

test('Đơn đã trả hàng hoặc đã huỷ không hiện mã QR đòi tiền', () => {
    const returned = { total_amount: 1000000, paid_amount: 600000, remaining_amount: 0,
        payments: [{ id: 1, status: 'COMPLETED', type: 'INCOME', amount: 1000000 }, { id: 2, status: 'COMPLETED', type: 'EXPENSE', payment_kind: 'REFUND', amount: 400000 }] };
    assert.equal(resolvePortalPaymentState(returned).qrAmount, 0);
    assert.equal(resolvePortalPaymentState({ ...returned, remaining_amount: 100000 }).qrAmount, 100000);
    assert.equal(resolvePortalPaymentState({ total_amount: 1000000, paid_amount: 0, status: 'CANCELLED' }).qrAmount, 0);
});

test('PortalQuotePage và mẫu in ẩn QR khi còn phải trả = 0 và không gắn QR vào khoản đang chờ', () => {
    const portalPageSrc = readFileSync(resolve(root, 'src/pages/PortalQuotePage.tsx'), 'utf8');
    assert.ok(portalPageSrc.includes('resolvePortalPaymentState'));
    assert.ok(portalPageSrc.includes('resolvePortalPaymentState(data).remaining'));
    assert.ok(!portalPageSrc.includes('resolveOrderDisplayTotals(data).totalAmount - Math.round(Number(data.paid_amount) || 0)'));
    assert.ok(portalPageSrc.includes('portalPaymentStatusLabel'));
    assert.ok(!portalPageSrc.includes('YÊU CẦU THANH TOÁN'));
    assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(portalPageSrc), false);

    const baseOrder = {
        order_code: 'SO-QR-01',
        status: 'SO_CONFIRMED',
        total_amount: 100000,
        paid_amount: 40000,
        items: [{ sku: 'SP-1', product_name_real: 'SP 1', quantity: 1, unit_price: 100000, subtotal: 100000 }],
        company_info: {
            COMPANY_NAME: 'Công ty Demo',
            COMPANY_BANK_NAME: 'Vietcombank',
            COMPANY_BANK_ACCOUNT: '0123456789',
            COMPANY_BANK_HOLDER: 'CONG TY DEMO',
        },
        payments: [{ id: 10, status: 'DRAFT', type: 'INCOME', amount: 60000 }],
    };

    const hiddenPrintHtml = buildPortalQuotePrintHtml({
        data: baseOrder,
        mode: 'standard',
        apiUrl: 'https://api.example.com',
        origin: 'https://app.example.com',
    });
    assert.ok(!hiddenPrintHtml.includes('ERP4U PAYMENT'));

    const salesTemplate = SYSTEM_TEMPLATES.find(t => t.id === 'system:a4-standard')!;
    const hiddenTemplateHtml = renderPrintHtml(salesTemplate.schema, baseOrder, { origin: 'https://app.example.com' });
    assert.ok(!hiddenTemplateHtml.includes('Quét VietQR'));

    const partialTemplateHtml = renderPrintHtml(salesTemplate.schema, {
        ...baseOrder,
        payments: [{ id: 11, status: 'DRAFT', type: 'INCOME', amount: 25000 }],
    }, { origin: 'https://app.example.com' });
    assert.ok(partialTemplateHtml.includes('Quét VietQR: 35.000'));
});
