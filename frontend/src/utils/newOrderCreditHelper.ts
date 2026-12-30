export interface NewOrderCreditPermissionInput {
    entitlementsLoading: boolean;
    isFinancePackageEnabled: boolean;
    canViewFinance: boolean;
    canCreateFinance: boolean;
}

export interface NewOrderCreditPermissions {
    canViewCredit: boolean;
    canApplyCredit: boolean;
}

export function getNewOrderCreditPermissions({
    entitlementsLoading,
    isFinancePackageEnabled,
    canViewFinance,
    canCreateFinance,
}: NewOrderCreditPermissionInput): NewOrderCreditPermissions {
    if (entitlementsLoading || !isFinancePackageEnabled || !canViewFinance) {
        return { canViewCredit: false, canApplyCredit: false };
    }
    return {
        canViewCredit: true,
        canApplyCredit: Boolean(canCreateFinance),
    };
}

export interface ShouldFetchNewOrderCreditInput {
    open: boolean;
    isNewOrder: boolean;
    isQuotation: boolean;
    isInternal: boolean;
    customerId?: number | null;
    canViewCredit: boolean;
}

export function shouldFetchNewOrderCredit({
    open,
    isNewOrder,
    isQuotation,
    isInternal,
    customerId,
    canViewCredit,
}: ShouldFetchNewOrderCreditInput): boolean {
    if (!open || !isNewOrder || isQuotation || isInternal || !canViewCredit) {
        return false;
    }
    const id = Number(customerId);
    return Number.isInteger(id) && id > 0;
}

export interface NewOrderCreditBannerInput {
    creditBalance: number;
    canViewCredit: boolean;
    canApplyCredit: boolean;
    isQuotation: boolean;
    rememberCredit: boolean;
}

export interface NewOrderCreditBannerState {
    messageText: string;
    showApplyButton: boolean;
    applied: boolean;
}

export function formatCreditAmountText(amount: number): string {
    const rounded = Math.max(0, Math.round(Number(amount) || 0));
    return `${rounded.toLocaleString('vi-VN')} đ`;
}

export function getNewOrderCreditBannerState({
    creditBalance,
    canViewCredit,
    canApplyCredit,
    isQuotation,
    rememberCredit,
}: NewOrderCreditBannerInput): NewOrderCreditBannerState | null {
    if (!canViewCredit || isQuotation) return null;
    const balance = Number(creditBalance) || 0;
    if (!Number.isFinite(balance) || balance <= 0) return null;
    const text = `Khách còn Credit ${formatCreditAmountText(balance)}`;
    return {
        messageText: canApplyCredit ? text : `${text}. Báo Kế toán nếu khách muốn dùng cho đơn này.`,
        showApplyButton: !isQuotation && Boolean(canApplyCredit),
        applied: Boolean(rememberCredit),
    };
}
