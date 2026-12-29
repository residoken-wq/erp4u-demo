// Thông tin công ty lấy từ cấu hình tenant; thiếu thì trả chuỗi rỗng (không dùng tên/dữ liệu mẫu).
export interface CompanyBrandConfig {
  COMPANY_NAME?: string | null;
  COMPANY_ADDRESS?: string | null;
  COMPANY_PHONE?: string | null;
  COMPANY_EMAIL?: string | null;
}

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function companyBrand(config?: CompanyBrandConfig | null) {
  return {
    name: clean(config?.COMPANY_NAME),
    address: clean(config?.COMPANY_ADDRESS),
    phone: clean(config?.COMPANY_PHONE),
    email: clean(config?.COMPANY_EMAIL),
  };
}

/** "Địa chỉ: X • Hotline: Y" — chỉ gồm phần có dữ liệu; rỗng nếu không có gì. */
export function companyContactLine(config?: CompanyBrandConfig | null): string {
  const b = companyBrand(config);
  const parts: string[] = [];
  if (b.address) parts.push(`Địa chỉ: ${b.address}`);
  if (b.phone) parts.push(`Hotline: ${b.phone}`);
  return parts.join(' • ');
}
