export function paymentVoucherNumber(id: number, type: string): string {
    const prefix = type === 'EXPENSE' ? 'PC' : 'PT';
    return `${prefix}-${String(id).padStart(6, '0')}`;
}
