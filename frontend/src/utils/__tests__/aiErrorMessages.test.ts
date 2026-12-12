import assert from 'node:assert/strict';
import test from 'node:test';
import { getAiErrorMessage } from '../aiErrorMessages.ts';

const knownMessages = {
  PACKAGE_REQUIRED: 'Tính năng yêu cầu nâng cấp gói dịch vụ. Liên hệ quản trị viên để nâng cấp.',
  PACKAGE_NOT_ENABLED: 'Gói tính năng AI chưa được kích hoạt trên hệ thống',
  AI_NOT_CONFIGURED: 'AI chưa được cấu hình, liên hệ quản trị viên',
  AI_KEY_MISSING: 'Chưa cấu hình API key AI, liên hệ quản trị viên',
  AI_QUOTA_EXCEEDED: 'Đã hết hạn mức AI của tháng',
  INSUFFICIENT_OCR_QUOTA: 'Đã hết hạn mức đọc chứng từ (OCR) của gói AI trong tháng',
  INSUFFICIENT_STT_QUOTA: 'Đã hết hạn mức nhận dạng giọng nói của tháng',
};

for (const [code, expected] of Object.entries(knownMessages)) {
  test(`getAiErrorMessage: ${code}`, () => {
    assert.equal(getAiErrorMessage(code, 'Thông báo API'), expected);
  });
}

test('getAiErrorMessage: thiếu gói có tên gói', () => {
  assert.equal(
    getAiErrorMessage('PACKAGE_REQUIRED', 'Thông báo API', 'Gói Demo'),
    'Tính năng yêu cầu gói Gói Demo. Liên hệ quản trị viên để nâng cấp.',
  );
});

test('getAiErrorMessage: mã lạ ưu tiên thông báo API', () => {
  assert.equal(getAiErrorMessage('UNKNOWN_CODE', 'Thông báo API'), 'Thông báo API');
});

test('getAiErrorMessage: mã lạ không có thông báo API', () => {
  assert.equal(getAiErrorMessage('UNKNOWN_CODE'), 'Có lỗi xảy ra khi xử lý yêu cầu');
  assert.equal(getAiErrorMessage('constructor'), 'Có lỗi xảy ra khi xử lý yêu cầu');
});
