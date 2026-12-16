/**
 * GOLIVE-FIX19: tiện ích để sổ quỹ chỉ tải giao dịch trong kỳ (+ dòng trước kỳ cần cho
 * số dư đầu kỳ) thay vì tải toàn bảng `transactions`.
 */

/**
 * Ngày dạng `YYYY-MM-DD` hợp lệ để so sánh trực tiếp với cột `date` trong SQL.
 * Với ngày hợp lệ, so sánh chuỗi (JS cũ) và so sánh `date` (Postgres) cho cùng kết quả.
 * Ngày không hợp lệ (vd. `2026-13-01`) thì gọi nơi dùng quay về đường cũ để giữ nguyên hành vi.
 */
export function isSqlComparableDate(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Mã tháng `YYYY-MM` hợp lệ (tháng 01–12), như `period_key` của kỳ kế toán. */
export function isLedgerMonthKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^([1-9]\d{3})-(\d{2})$/.exec(value);
  return !!match && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

/**
 * Ngày đầu tháng kế tiếp của `YYYY-MM`. Với ngày hợp lệ `d`:
 * `d.slice(0, 7) > month` ⇔ `d >= firstDayOfNextMonth(month)`.
 */
export function firstDayOfNextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  return `${nextY}-${String(nextM).padStart(2, '0')}-01`;
}
