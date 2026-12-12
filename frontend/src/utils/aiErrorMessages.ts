import { getPackageLabel } from '../config/packages.ts';

const AI_ERROR_MESSAGES: Record<string, string> = {
  PACKAGE_NOT_ENABLED: 'Gói tính năng AI chưa được kích hoạt trên hệ thống',
  AI_NOT_CONFIGURED: 'AI chưa được cấu hình, liên hệ quản trị viên',
  AI_KEY_MISSING: 'Chưa cấu hình API key AI, liên hệ quản trị viên',
  AI_QUOTA_EXCEEDED: 'Đã hết hạn mức AI của tháng',
  INSUFFICIENT_OCR_QUOTA: 'Đã hết hạn mức đọc chứng từ (OCR) của gói AI trong tháng',
  INSUFFICIENT_STT_QUOTA: 'Đã hết hạn mức nhận dạng giọng nói của tháng',
};

export function getAiErrorMessage(
  code?: string | null,
  apiMessage?: string,
  packageName?: string,
): string {
  if (code === 'PACKAGE_REQUIRED') {
    const name = typeof packageName === 'string' ? packageName.trim() : '';
    return name
      ? `Tính năng yêu cầu gói ${getPackageLabel(name)}. Liên hệ quản trị viên để nâng cấp.`
      : 'Tính năng yêu cầu nâng cấp gói dịch vụ. Liên hệ quản trị viên để nâng cấp.';
  }
  if (code && Object.prototype.hasOwnProperty.call(AI_ERROR_MESSAGES, code)) {
    return AI_ERROR_MESSAGES[code];
  }
  return typeof apiMessage === 'string' && apiMessage.trim() ? apiMessage : 'Có lỗi xảy ra khi xử lý yêu cầu';
}
