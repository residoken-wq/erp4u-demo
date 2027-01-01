import { BadRequestException } from '@nestjs/common';

/**
 * Chuẩn hoá giá trị mức tồn tối thiểu nhận từ API.
 * - undefined: không gửi trường này (giữ nguyên giá trị đang lưu).
 * - null hoặc chuỗi rỗng: không theo dõi (lưu NULL).
 * - số không âm, tối đa 2 số lẻ: giữ nguyên (0 = chỉ báo khi hết).
 * - còn lại: BadRequestException.
 */
export function normalizeMinStock(raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text === '') return null;
    if (!/^\d+(\.\d{1,2})?$/.test(text)) throw invalidMinStock();
    return Number(text);
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) throw invalidMinStock();
    if (Math.abs(Math.round(raw * 100) - raw * 100) > 1e-6) throw invalidMinStock();
    if (raw > 9999999999999.99) throw invalidMinStock();
    return raw;
  }
  throw invalidMinStock();
}

function invalidMinStock(): BadRequestException {
  return new BadRequestException('Mức tồn tối thiểu phải là số không âm, tối đa 2 chữ số thập phân');
}

/** Áp chuẩn hoá lên một bản sao dữ liệu ghi; không đụng object gốc. */
export function withNormalizedMinStock<T extends Record<string, any>>(data: T): T {
  if (!data || typeof data !== 'object' || !('min_stock' in data)) return data;
  const value = normalizeMinStock(data.min_stock);
  const copy: Record<string, any> = { ...data };
  if (value === undefined) delete copy.min_stock;
  else copy.min_stock = value;
  return copy as T;
}
