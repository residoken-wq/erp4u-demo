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
    pooledShipping = 0,
): number {
    const receivedAmount = Number.isFinite(received) ? Number(received) : 0;
    const remaining = Math.min(Number(committed || 0) + pooledShipping, receivedAmount) - Number(paid || 0) - returned;
    return Math.max(0, Number(remaining.toFixed(2)));
}

export interface PurchaseDebtAllocationTarget {
    po_id: number;
    capacity: number;
}

/**
 * Phân bổ số giảm công nợ NCC theo thứ tự: PO nguồn trước, sau đó các PO còn nợ khác theo thứ tự truyền vào.
 * Mỗi PO nhận tối đa capacity của nó; phần không phân bổ hết được trả về trong `remainder`.
 */
export function allocatePurchaseDebtReduction(
    amount: number,
    sources: PurchaseDebtAllocationTarget[],
    others: PurchaseDebtAllocationTarget[],
): { allocations: Array<{ po_id: number; amount: number }>; remainder: number } {
    let remaining = Math.max(0, Number(Number(amount || 0).toFixed(2)));
    const byPo = new Map<number, number>();
    for (const target of [...sources, ...others]) {
        if (remaining <= 0) break;
        const share = Number(Math.min(remaining, Math.max(0, Number(target.capacity || 0))).toFixed(2));
        if (share <= 0) continue;
        byPo.set(target.po_id, Number(((byPo.get(target.po_id) ?? 0) + share).toFixed(2)));
        remaining = Number((remaining - share).toFixed(2));
    }
    return {
        allocations: Array.from(byPo, ([po_id, value]) => ({ po_id, amount: value })),
        remainder: remaining,
    };
}
