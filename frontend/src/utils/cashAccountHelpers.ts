export interface CashAccountOption {
  id: number;
  code: string;
  name: string;
  type: 'CASH' | 'BANK' | 'UNCLASSIFIED' | string;
  bank_name?: string | null;
  account_number_masked?: string | null;
  has_account_number?: boolean;
  account_holder?: string | null;
  initial_balance?: number;
  is_system?: boolean;
  is_active?: boolean;
  is_default?: boolean;
}

export function maskAccountNumberDisplay(raw?: string | null): string | null {
  if (!raw || !String(raw).trim()) return null;
  const trimmed = String(raw).trim();
  if (trimmed.length <= 4) return '****';
  const maskLen = Math.min(8, Math.max(4, trimmed.length - 4));
  return '*'.repeat(maskLen) + trimmed.slice(-4);
}

export function formatCashAccountLabel(account?: Partial<CashAccountOption> | null): string {
  if (!account) return 'Chưa phân loại';
  const parts: string[] = [account.name || account.code || 'Tài khoản'];
  if (account.type === 'BANK') {
    const bankMeta = [account.bank_name, account.account_number_masked]
      .filter(Boolean)
      .join(' ');
    if (bankMeta) parts.push(`(${bankMeta})`);
  }
  return parts.join(' ');
}

export function isSelectableCashAccount(account: CashAccountOption): boolean {
  return account.is_active !== false && !account.is_system && account.type !== 'UNCLASSIFIED';
}

export function pickDefaultCashAccountId(
  accounts: CashAccountOption[],
  preferredId?: number | null,
  channel?: 'CASH' | 'BANK',
): number | undefined {
  const selectable = accounts.filter(isSelectableCashAccount);
  if (selectable.length === 0) return undefined;

  if (preferredId && selectable.some((a) => a.id === preferredId)) {
    return preferredId;
  }
  if (channel) {
    const defaultOfChannel = selectable.find(
      (a) => a.type === channel && a.is_default,
    );
    if (defaultOfChannel) return defaultOfChannel.id;
    const firstOfChannel = selectable.find((a) => a.type === channel);
    if (firstOfChannel) return firstOfChannel.id;
  }
  const flagDefault = selectable.find((a) => a.is_default);
  if (flagDefault) return flagDefault.id;
  return selectable[0].id;
}

export const CASH_FLOW_REFERENCE_TYPES = [
  'SALES',
  'SALES_REFUND',
  'PURCHASE',
  'BULK_PURCHASE',
  'PAYSLIP',
  'SHIPPING',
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
  'STOCKTAKE_SHORTAGE',
  'STOCKTAKE_SURPLUS',
] as const;

export function isCashFlowReferenceType(refType?: string | null): boolean {
  if (refType == null) return true;
  const normalized = String(refType).trim().toUpperCase();
  if (!normalized) return true;
  if ((NON_CASH_REFERENCE_TYPES as readonly string[]).includes(normalized)) {
    return false;
  }
  return (CASH_FLOW_REFERENCE_TYPES as readonly string[]).includes(normalized);
}

export function verifyLedgerBalanceEquation(row: {
  opening_balance: number;
  inflow: number;
  outflow: number;
  closing_balance: number;
}): boolean {
  const expected = Number(row.opening_balance) + Number(row.inflow) - Number(row.outflow);
  return Math.abs(expected - Number(row.closing_balance)) < 0.001;
}
