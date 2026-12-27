import { todayVN } from './business-date';

export type RoutingPriceValidity = 'NO_LIMIT' | 'ACTIVE' | 'EXPIRED' | 'NOT_STARTED';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!DATE_ONLY.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Chuẩn hoá ngày nghiệp vụ YYYY-MM-DD; rỗng/null => null; sai định dạng => ném RangeError. */
export function parseOptionalBusinessDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !isRealDate(value)) {
    throw new RangeError('Ngày phải có định dạng YYYY-MM-DD hợp lệ.');
  }
  return value;
}

function toDateOnly(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return todayVN(value);
  const s = String(value).slice(0, 10);
  return isRealDate(s) ? s : null;
}

/** Trạng thái hiệu lực của giá công đoạn theo ngày nghiệp vụ VN (so sánh chuỗi YYYY-MM-DD). */
export function routingPriceValidity(
  validFrom: unknown,
  validTo: unknown,
  today: string = todayVN(),
): RoutingPriceValidity {
  const from = toDateOnly(validFrom);
  const to = toDateOnly(validTo);
  if (from && today < from) return 'NOT_STARTED';
  if (to && today > to) return 'EXPIRED';
  return from || to ? 'ACTIVE' : 'NO_LIMIT';
}
