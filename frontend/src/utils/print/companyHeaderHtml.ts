import { escapeHtml } from '../sanitizeHtml.ts';
import { sanitizePrintImageUrl } from '../portalPrintHtml.ts';

/** Đầu trang chứng từ: banner của công ty, chưa có thì tên và liên hệ dạng chữ. Không bao giờ dùng ảnh công ty mẫu. */
export function companyHeaderHtml(config: Record<string, any> | null | undefined, apiUrl: string): string {
  const banner = sanitizePrintImageUrl(config?.PRINT_HEADER_BANNER, { apiUrl, uploadsMode: 'api' });
  if (banner) {
    return `<img src="${escapeHtml(banner)}" alt="${escapeHtml(config?.COMPANY_NAME || '')}" style="max-height: 80px; max-width: 100%;" />`;
  }
  const contact = [config?.COMPANY_PHONE && `ĐT: ${config.COMPANY_PHONE}`, config?.COMPANY_EMAIL].filter(Boolean).join(' · ');
  return [
    config?.COMPANY_NAME && `<div style="font-size: 16px; font-weight: bold;">${escapeHtml(config.COMPANY_NAME)}</div>`,
    config?.COMPANY_ADDRESS && `<div style="font-size: 12px;">${escapeHtml(config.COMPANY_ADDRESS)}</div>`,
    contact && `<div style="font-size: 12px;">${escapeHtml(contact)}</div>`,
  ].filter(Boolean).join('');
}
