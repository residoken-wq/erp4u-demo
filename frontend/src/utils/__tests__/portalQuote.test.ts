import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidPortalContactFormat, needsStaffConfirmation, portalProductName, portalStatus } from '../portalQuote.ts';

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
