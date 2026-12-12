export type CashAccountType = 'CASH' | 'BANK' | 'UNCLASSIFIED';

export const UNCLASSIFIED_ACCOUNT_CODE = 'UNCLASSIFIED';
export const DEFAULT_CASH_ACCOUNT_CODE = 'CASH_MAIN';
export const DEFAULT_BANK_ACCOUNT_CODE = 'BANK_MAIN';
export const STOCKTAKE_SHORTAGE_REFERENCE_TYPE = 'STOCKTAKE_SHORTAGE';
export const STOCKTAKE_SURPLUS_REFERENCE_TYPE = 'STOCKTAKE_SURPLUS';

export const FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS = {
  DEFAULT_ACCOUNT_ID: 'FINANCE_DEFAULT_ACCOUNT_ID',
  DEFAULT_CASH_ACCOUNT_ID: 'FINANCE_DEFAULT_CASH_ACCOUNT_ID',
  DEFAULT_BANK_ACCOUNT_ID: 'FINANCE_DEFAULT_BANK_ACCOUNT_ID',
} as const;

/**
 * Danh sách `reference_type` có phát sinh dòng tiền thật (vào/ra quỹ tiền mặt hoặc ngân hàng).
 * Các giao dịch thu/chi nhập tay (`reference_type` null/rỗng) mặc định là có dòng tiền.
 * Các `reference_type` không nằm trong danh sách này (bao gồm giá vốn, đảo giá vốn, cấn trừ công nợ,
 * hoàn chi phí NPL, ghi có khách hàng, hoặc loại lạ chưa định nghĩa) được coi là bút toán không dùng tiền.
 */
export const CASH_FLOW_REFERENCE_TYPES = [
  'SALES',
  'SALES_REFUND',
  'PURCHASE',
  'BULK_PURCHASE',
  'PAYSLIP',
  'SHIPPING',
  // Ca thu ngân POS: nộp/rút tiền giữa ca và chênh lệch khi đóng ca đều là tiền mặt thật tại quầy.
  'POS_SHIFT_CASH_IN',
  'POS_SHIFT_CASH_OUT',
  'POS_SHIFT_ADJUSTMENT',
] as const;

export const NON_CASH_REFERENCE_TYPES = [
  'GOODS_ISSUE_PRODUCT',
  'GOODS_ISSUE_NPL',
  'SALES_RETURN_COGS_REVERSAL',
  'PURCHASE_RETURN_DEBT_OFFSET',
  'GOODS_RETURN_NPL',
  'CUSTOMER_CREDIT',
  'CUSTOMER_CREDIT_OFFSET',
  'CUSTOMER_CREDIT_OFFSET_REVERSAL',
  'CREDIT_OFFSET',
  'DEBT_OFFSET',
  STOCKTAKE_SHORTAGE_REFERENCE_TYPE,
  STOCKTAKE_SURPLUS_REFERENCE_TYPE,
] as const;

export function normalizeReferenceType(refType?: string | null): string | null {
  if (refType == null) return null;
  const trimmed = String(refType).trim().toUpperCase();
  return trimmed === '' ? null : trimmed;
}

export function isStocktakeReferenceType(refType?: string | null): boolean {
  const normalized = normalizeReferenceType(refType);
  return normalized === STOCKTAKE_SHORTAGE_REFERENCE_TYPE || normalized === STOCKTAKE_SURPLUS_REFERENCE_TYPE;
}

export function isCashFlowReferenceType(refType?: string | null): boolean {
  const normalized = normalizeReferenceType(refType);
  // Chỉ mặc định coi là có dòng tiền khi do người dùng nhập tay (không có reference_type)
  if (normalized === null) return true;
  if ((NON_CASH_REFERENCE_TYPES as readonly string[]).includes(normalized)) {
    return false;
  }
  return (CASH_FLOW_REFERENCE_TYPES as readonly string[]).includes(normalized);
}

export function isCashFlowTransaction(
  tx?: { reference_type?: string | null } | null,
): boolean {
  if (!tx) return false;
  return isCashFlowReferenceType(tx.reference_type);
}

export function buildCashFlowSqlCondition(columnExpr = '"reference_type"'): string {
  const quotedTypes = CASH_FLOW_REFERENCE_TYPES.map((t) => `'${t}'`).join(', ');
  return `(${columnExpr} IS NULL OR BTRIM(${columnExpr}) = '' OR UPPER(BTRIM(${columnExpr})) IN (${quotedTypes}))`;
}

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
  reference_type?: string | null;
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
 * Chỉ tính các giao dịch có dòng tiền thật (`isCashFlowTransaction`) đã duyệt/hoàn tất (`status === 'COMPLETED'`).
 * Hỗ trợ số dư âm (cả đầu kỳ và cuối kỳ).
 */
export type LedgerAccountSnapshot = PeriodBalanceSummary & {
  account_id: number;
} & Pick<SafeCashAccountDto, 'code' | 'name' | 'type' | 'bank_name' | 'account_number_masked' | 'is_system' | 'is_active' | 'is_default'>;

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
    if (!isCashFlowTransaction(t)) continue;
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
 * Mô phỏng & kiểm tra bất biến bảo toàn tổng thu/chi dòng tiền khi migration gán giao dịch cũ
 * thiếu cash_account_id sang tài khoản hệ thống "Chưa phân loại".
 * Bút toán không dùng tiền giữ nguyên `cash_account_id = null`.
 */
export function applyLegacyAccountBackfill<
  T extends {
    cash_account_id?: number | null;
    type: string;
    status?: string;
    amount: number | string;
    reference_type?: string | null;
  },
>(rows: T[], unclassifiedAccountId: number): T[] {
  return rows.map((row) => ({
    ...row,
    cash_account_id: !isCashFlowTransaction(row)
      ? null
      : row.cash_account_id != null
        ? row.cash_account_id
        : unclassifiedAccountId,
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

export function summarizeCashFlowTotals<
  T extends {
    type: string;
    status?: string;
    amount: number | string;
    reference_type?: string | null;
  },
>(rows: T[]) {
  return summarizeIncomeExpenseTotals(rows.filter((r) => isCashFlowTransaction(r)));
}

export function sanitizeCsvCell(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  const str = value == null ? '' : String(value);
  const needsPrefix = /^[=+\-@\t\r]/.test(str);
  const safe = needsPrefix ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Tính tổng số dư ban đầu (`initial_balance`) của các tài khoản quỹ đang hoạt động,
 * dùng chung cho `FinanceService.getSummary()` và `CashFlowService` để khớp Sổ quỹ.
 */
export async function getActiveCashAccountsInitialBalance(
  cashAccountsService?: {
    findAll?: () => Promise<Array<{ initial_balance?: number | string | null }>>;
  } | null,
): Promise<number> {
  if (!cashAccountsService || typeof cashAccountsService.findAll !== 'function') {
    return 0;
  }
  const accounts = await cashAccountsService.findAll();
  return accounts.reduce((sum, acc) => sum + Number(acc?.initial_balance || 0), 0);
}
