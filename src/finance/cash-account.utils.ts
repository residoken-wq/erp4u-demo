export type CashAccountType = 'CASH' | 'BANK' | 'UNCLASSIFIED';

export const UNCLASSIFIED_ACCOUNT_CODE = 'UNCLASSIFIED';
export const DEFAULT_CASH_ACCOUNT_CODE = 'CASH_MAIN';
export const DEFAULT_BANK_ACCOUNT_CODE = 'BANK_MAIN';

export const FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS = {
  DEFAULT_ACCOUNT_ID: 'FINANCE_DEFAULT_ACCOUNT_ID',
  DEFAULT_CASH_ACCOUNT_ID: 'FINANCE_DEFAULT_CASH_ACCOUNT_ID',
  DEFAULT_BANK_ACCOUNT_ID: 'FINANCE_DEFAULT_BANK_ACCOUNT_ID',
} as const;

export interface SafeCashAccountDto {
  id: number;
  code: string;
  name: string;
  type: CashAccountType;
  bank_name: string | null;
  account_number_masked: string | null;
  has_account_number: boolean;
  account_holder: string | null;
  initial_balance: number;
  is_system: boolean;
  is_active: boolean;
  is_default: boolean;
  sort_order: number;
  note: string | null;
  created_at?: Date;
  updated_at?: Date;
}

/**
 * Che bớt số tài khoản ngân hàng khi hiển thị danh sách / trả về API.
 * Luôn chỉ giữ lại tối đa 4 ký tự cuối (nếu độ dài <= 4 thì che toàn bộ).
 */
export function maskAccountNumber(raw?: string | null): string | null {
  if (!raw || !String(raw).trim()) return null;
  const trimmed = String(raw).trim();
  if (trimmed.length <= 4) {
    return '****';
  }
  const maskLen = Math.min(8, Math.max(4, trimmed.length - 4));
  return '*'.repeat(maskLen) + trimmed.slice(-4);
}

export function toSafeCashAccountDto(account: any): SafeCashAccountDto | null {
  if (!account) return null;
  const rawAccNum = account.account_number ?? null;
  return {
    id: Number(account.id),
    code: account.code,
    name: account.name,
    type: account.type,
    bank_name: account.bank_name ?? null,
    account_number_masked:
      account.account_number_masked ?? maskAccountNumber(rawAccNum),
    has_account_number: Boolean(
      account.has_account_number ?? (rawAccNum && String(rawAccNum).trim()),
    ),
    account_holder: account.account_holder ?? null,
    initial_balance: Number(account.initial_balance ?? 0),
    is_system: Boolean(account.is_system),
    is_active: account.is_active !== false,
    is_default: Boolean(account.is_default),
    sort_order: Number(account.sort_order ?? 100),
    note: account.note ?? null,
    created_at: account.created_at,
    updated_at: account.updated_at,
  };
}

export interface TransactionSnapshotForBalance {
  id?: number;
  date: string;
  type: 'INCOME' | 'EXPENSE' | string;
  status: 'DRAFT' | 'COMPLETED' | 'CANCELLED' | string;
  amount: number | string;
  cash_account_id?: number | null;
}

export interface PeriodBalanceSummary {
  opening_balance: number;
  inflow: number;
  outflow: number;
  net_change: number;
  closing_balance: number;
  transaction_count: number;
  draft_inflow: number;
  draft_outflow: number;
}

/**
 * Tính số dư đầu kỳ, phát sinh thu/chi trong kỳ và số dư cuối kỳ cho 1 tài khoản quỹ.
 * Chỉ tính các giao dịch đã duyệt/hoàn tất (`status === 'COMPLETED'`).
 * Hỗ trợ số dư âm (cả đầu kỳ và cuối kỳ).
 */
export function computePeriodBalances(
  initialBalance: number,
  transactions: TransactionSnapshotForBalance[],
  dateFrom: string,
  dateTo: string,
): PeriodBalanceSummary {
  let openingBalance = Number(initialBalance || 0);
  let inflow = 0;
  let outflow = 0;
  let transactionCount = 0;
  let draftInflow = 0;
  let draftOutflow = 0;

  for (const t of transactions) {
    const amt = Number(t.amount || 0);
    const txDate = String(t.date || '').slice(0, 10);
    if (!txDate) continue;

    if (t.status === 'DRAFT') {
      if (txDate >= dateFrom && txDate <= dateTo) {
        if (t.type === 'INCOME') draftInflow += amt;
        else if (t.type === 'EXPENSE') draftOutflow += amt;
      }
      continue;
    }

    if (t.status !== 'COMPLETED') continue;

    if (txDate < dateFrom) {
      if (t.type === 'INCOME') openingBalance += amt;
      else if (t.type === 'EXPENSE') openingBalance -= amt;
    } else if (txDate >= dateFrom && txDate <= dateTo) {
      transactionCount += 1;
      if (t.type === 'INCOME') inflow += amt;
      else if (t.type === 'EXPENSE') outflow += amt;
    }
  }

  const netChange = inflow - outflow;
  const closingBalance = openingBalance + netChange;

  return {
    opening_balance: openingBalance,
    inflow,
    outflow,
    net_change: netChange,
    closing_balance: closingBalance,
    transaction_count: transactionCount,
    draft_inflow: draftInflow,
    draft_outflow: draftOutflow,
  };
}

/**
 * Mô phỏng & kiểm tra bất biến bảo toàn tổng thu/chi khi migration gán giao dịch cũ
 * thiếu cash_account_id sang tài khoản hệ thống "Chưa phân loại".
 */
export function applyLegacyAccountBackfill<
  T extends { cash_account_id?: number | null; type: string; status?: string; amount: number | string },
>(rows: T[], unclassifiedAccountId: number): T[] {
  return rows.map((row) => ({
    ...row,
    cash_account_id:
      row.cash_account_id != null ? row.cash_account_id : unclassifiedAccountId,
  }));
}

export function summarizeIncomeExpenseTotals<
  T extends { type: string; status?: string; amount: number | string },
>(rows: T[]) {
  let totalIncome = 0;
  let totalExpense = 0;
  let completedIncome = 0;
  let completedExpense = 0;

  for (const r of rows) {
    const amt = Number(r.amount || 0);
    const isCompleted = !r.status || r.status === 'COMPLETED';
    if (r.type === 'INCOME') {
      totalIncome += amt;
      if (isCompleted) completedIncome += amt;
    } else if (r.type === 'EXPENSE') {
      totalExpense += amt;
      if (isCompleted) completedExpense += amt;
    }
  }

  return {
    count: rows.length,
    totalIncome,
    totalExpense,
    netTotal: totalIncome - totalExpense,
    completedIncome,
    completedExpense,
    netCompleted: completedIncome - completedExpense,
  };
}

export function sanitizeCsvCell(value: unknown): string {
  const str = value == null ? '' : String(value);
  // Prevent CSV formula injection (=, +, -, @, tab, CR)
  const needsPrefix = /^[=+\-@\t\r]/.test(str);
  const safe = needsPrefix ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
