import type { CashAccountOption } from './cashAccountHelpers';

export interface PosShiftUser {
  id: number;
  username: string;
  full_name?: string | null;
}

export interface PosShiftDenomination {
  denomination: number;
  count: number;
}

export interface PosShiftRecord {
  id: number;
  shift_code: string;
  register_code: string;
  cashier_id: number;
  cashier?: PosShiftUser | null;
  cash_account_id: number;
  cash_account?: CashAccountOption | null;
  business_date: string;
  status: 'OPEN' | 'CLOSED';
  opening_cash: number;
  cash_in_total: number;
  cash_out_total: number;
  expected_cash: number | null;
  actual_cash: number | null;
  difference_amount: number | null;
  denominations?: PosShiftDenomination[] | null;
  opening_note?: string | null;
  closing_note?: string | null;
  opened_at: string;
  closed_at?: string | null;
  closed_by_id?: number | null;
  closed_by?: PosShiftUser | null;
  close_request_key?: string | null;
  difference_transaction_id?: number | null;
}

export interface PosShiftCashMovement {
  id: number;
  pos_shift_id: number;
  type: 'CASH_IN' | 'CASH_OUT';
  amount: number;
  reason: string;
  created_by_id: number;
  created_by?: PosShiftUser | null;
  request_key?: string | null;
  transaction_id?: number | null;
  created_at: string;
}

export interface PosShiftDifferenceTransaction {
  id: number;
  type: string;
  status: string;
  amount: number;
  reference_type?: string | null;
  reference_code?: string | null;
  date?: string | null;
  description?: string | null;
}

export interface PosShiftSummary {
  shift: PosShiftRecord;
  orders_count: number;
  sales_total: number;
  revenue_by_method: {
    cash: number;
    transfer: number;
    pending_transfer?: number;
    other: number;
    total: number;
  };
  cash_sales_total: number;
  cash_refunds_total: number;
  refunds_total: number;
  returns_count: number;
  returns_total: number;
  opening_cash: number;
  cash_in_total: number;
  cash_out_total: number;
  expected_cash: number;
  actual_cash: number | null;
  difference_amount: number | null;
  cash_movements: PosShiftCashMovement[];
  difference_transaction?: PosShiftDifferenceTransaction | null;
  is_existing?: boolean;
}

export interface CurrentPosShiftResponse {
  shift: PosShiftRecord | null;
  summary: PosShiftSummary | null;
}

export interface ListPosShiftsResponse {
  data: PosShiftRecord[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export const POS_SHIFT_DENOMINATIONS = [
  500000,
  200000,
  100000,
  50000,
  20000,
  10000,
  5000,
  2000,
  1000,
] as const;

export function generatePosShiftRequestKey(prefix = 'pos-shift'): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 20) || 'pos';
  const rawUuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${safePrefix}-${rawUuid}`.slice(0, 64);
}

export function getTodayVNDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

// Ngày ca theo giờ VN: chuỗi YYYY-MM-DD giữ nguyên; thời điểm có múi giờ (vd. 2026-02-28T17:30:00Z) quy về ngày VN.
export function shiftBusinessDateVN(value: string | Date): string {
  const text = value instanceof Date ? "" : String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const hasZone = value instanceof Date || /T.*(Z|[+-]\d{2}:?\d{2})$/.test(text);
  const date = value instanceof Date ? value : new Date(text);
  if (!hasZone || !Number.isFinite(date.getTime())) return text.slice(0, 10);
  return getTodayVNDateString(date);
}

export function isShiftFromPreviousDay(
  shift?: Pick<PosShiftRecord, 'business_date' | 'status'> | null,
  todayDate: string = getTodayVNDateString(),
): boolean {
  if (!shift || shift.status !== 'OPEN' || !shift.business_date) return false;
  return shiftBusinessDateVN(shift.business_date) !== todayDate;
}

export function calculateDenominationsTotal(
  denominations: ReadonlyArray<PosShiftDenomination>,
): number {
  return denominations.reduce((sum, item) => {
    const denom = Number(item.denomination || 0);
    const count = Math.max(0, Math.floor(Number(item.count || 0)));
    if (!Number.isFinite(denom) || denom <= 0 || !Number.isFinite(count) || count <= 0) {
      return sum;
    }
    return sum + Math.round(denom * count);
  }, 0);
}

export function calculateShiftDifference(
  actualCash: number | null | undefined,
  expectedCash: number | null | undefined,
): number | null {
  if (actualCash === null || actualCash === undefined || !Number.isFinite(Number(actualCash))) {
    return null;
  }
  const diffCents = Math.round((Number(actualCash) - Number(expectedCash || 0)) * 100);
  return Math.round(diffCents) / 100;
}

export function getPosCheckoutShiftBlockReason(params: {
  currentShift: PosShiftRecord | null;
  shiftLoading?: boolean;
  canViewShift?: boolean;
  shiftRequired?: boolean;
}): string | null {
  if (params.shiftRequired === false) return null;
  if (params.shiftLoading) {
    return 'Đang kiểm tra trạng thái ca thu ngân...';
  }
  if (params.canViewShift === false) {
    return 'Không thể thanh toán do chưa có quyền xem ca thu ngân (POS_SHIFT:view)';
  }
  if (!params.currentShift || params.currentShift.status !== 'OPEN') {
    return 'Chưa mở ca thu ngân. Vui lòng mở ca trước khi thanh toán.';
  }
  return null;
}

export function isPosShiftCheckoutError(status?: number, errMsg?: string): boolean {
  if (status !== 400) return false;
  const text = String(errMsg || '').toLowerCase();
  return (
    text.includes('ca thu ngân') ||
    text.includes('pos_shift') ||
    text.includes('mở ca') ||
    text.includes('đóng ca') ||
    text.includes('đã đóng') ||
    text.includes('ngày hiện tại')
  );
}
