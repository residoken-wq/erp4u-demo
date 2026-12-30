import { ForbiddenException } from '@nestjs/common';

export function paymentAccess(req: any) {
    const has = (module: string, action: string) => Boolean(
        req?.hasGroupPermission?.(module, action) ||
        req?.matchedModulePermissions?.some(p => p.moduleCode === module && p.action === action),
    );
    return {
        salesWrite: has('SALES', 'can_create') || has('SALES', 'can_update'),
        salesUpdate: has('SALES', 'can_update'),
        financeCreate: has('FINANCE', 'can_create'),
        financeUpdate: has('FINANCE', 'can_update'),
        financeDelete: has('FINANCE', 'can_delete'),
    };
}

export type PaymentAccess = ReturnType<typeof paymentAccess>;

export function prepareReceipt(data: any, rights: PaymentAccess) {
    if (!rights.salesWrite) throw new ForbiddenException('Cần quyền tạo hoặc sửa đơn bán để lập khoản thu');
    return rights.financeUpdate ? data : { ...data, status: 'DRAFT', is_accounting: false, allow_overpayment: false, cash_account_id: undefined, account_id: undefined };
}
