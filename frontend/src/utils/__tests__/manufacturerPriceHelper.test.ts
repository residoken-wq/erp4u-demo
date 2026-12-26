import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoutingConfirmPrompt,
  extractSupplierPriceErrorMessage,
  parseVndInput,
} from '../manufacturerPriceHelper.ts';

describe('manufacturerPriceHelper', () => {
  it('dựng nội dung Modal.confirm cho ROUTING_STEP_MISSING', () => {
    const prompt = buildRoutingConfirmPrompt(
      {
        code: 'ROUTING_STEP_MISSING',
        productName: 'Áo thun Demo',
        processName: 'May vắt sổ',
        stepOrder: 4,
      },
      'Xưởng May Demo 01',
      25000,
    );

    assert.ok(prompt);
    assert.match(prompt.content, /Sản phẩm Áo thun Demo chưa có công đoạn May vắt sổ/);
    assert.match(prompt.content, /thêm vào cuối quy trình \(bước 4\)/);
    assert.match(prompt.content, /xưởng Xưởng May Demo 01/);
    assert.match(prompt.content, /25[.,]000 ₫/);
    assert.match(prompt.content, /Giá thành sản phẩm sẽ tính thêm chi phí này/);
  });

  it('dựng nội dung Modal.confirm cho ROUTING_STEP_UNASSIGNED', () => {
    const prompt = buildRoutingConfirmPrompt(
      {
        code: 'ROUTING_STEP_UNASSIGNED',
        productName: 'Áo khoác Demo',
        processName: 'Cắt vải',
      },
      'Xưởng Cắt Demo',
      18500,
    );

    assert.ok(prompt);
    assert.match(prompt.content, /Công đoạn Cắt vải của sản phẩm Áo khoác Demo chưa gắn xưởng/);
    assert.match(prompt.content, /xưởng Xưởng Cắt Demo/);
    assert.match(prompt.content, /18[.,]500 ₫/);
    assert.match(prompt.content, /Giá thành sản phẩm sẽ tính thêm chi phí này/);
  });

  it('trả về null với mã 409 khác như ROUTING_STEP_OTHER_SUPPLIER', () => {
    assert.equal(
      buildRoutingConfirmPrompt(
        {
          code: 'ROUTING_STEP_OTHER_SUPPLIER',
          productName: 'Áo thun Demo',
          processName: 'May vắt sổ',
          currentSupplierName: 'Xưởng Khác',
        },
        'Xưởng May Demo 01',
        25000,
      ),
      null,
    );
    assert.equal(buildRoutingConfirmPrompt(undefined, 'Xưởng A', 1000), null);
  });

  it('ưu tiên lấy đúng thông báo backend cho 409/403/400 và fallback khi thiếu', () => {
    const otherSupplierMsg =
      'Công đoạn May vắt sổ của sản phẩm Áo thun Demo đang giao cho xưởng Xưởng Khác. Đổi xưởng trong Sản phẩm → Quy trình.';
    assert.equal(
      extractSupplierPriceErrorMessage({ response: { status: 409, data: { message: otherSupplierMsg } } }),
      otherSupplierMsg,
    );
    assert.equal(
      extractSupplierPriceErrorMessage({
        response: { status: 403, data: { message: 'Bạn không có quyền sửa quy trình sản phẩm.' } },
      }),
      'Bạn không có quyền sửa quy trình sản phẩm.',
    );
    assert.equal(
      extractSupplierPriceErrorMessage({
        response: { status: 400, data: { message: ['Giá phải lớn hơn 0', 'Thiếu sản phẩm'] } },
      }),
      'Giá phải lớn hơn 0, Thiếu sản phẩm',
    );
    assert.equal(extractSupplierPriceErrorMessage({ response: { status: 500, data: {} } }), 'Lỗi thêm giá');
    assert.equal(extractSupplierPriceErrorMessage(new Error('Network Error')), 'Lỗi thêm giá');
  });

  it('parseVndInput chỉ giữ chữ số từ chuỗi có dấu phẩy/ký tự khác và trả về rỗng khi trống', () => {
    assert.equal(parseVndInput('25,000'), 25000);
    assert.equal(parseVndInput('1,250,000 ₫'), 1250000);
    assert.equal(parseVndInput('-12.345'), 12345);
    assert.equal(parseVndInput('abc'), '');
    assert.equal(parseVndInput(''), '');
    assert.equal(parseVndInput(undefined), '');
    assert.equal(parseVndInput(32000), 32000);
  });
});
