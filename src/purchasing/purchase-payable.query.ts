export const nonPayablePurchaseStatuses = ['DRAFT', 'CANCELLED'];
export const pooledPurchaseType = 'POOLED';

export function isPayablePurchaseOrder(order: { type: string; status: string }): boolean {
    return order.type !== pooledPurchaseType && !nonPayablePurchaseStatuses.includes(order.status);
}

export function calculatePurchasePayable(
    committed: string | number,
    paid: string | number,
    received: number | null,
    returned: number,
): number {
    const receivedAmount = Number.isFinite(received) ? Number(received) : 0;
    const remaining = Math.min(Number(committed || 0), receivedAmount) - Number(paid || 0) - returned;
    return Math.max(0, Number(remaining.toFixed(2)));
}
