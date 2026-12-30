type Order = {
    id: number;
    type: string;
    child_pos?: { id: number; status?: string }[];
};

export function receiptOrderIds(order: Order) {
    const ids = new Set([order.id]);
    if (order.type === 'POOLED') {
        for (const child of order.child_pos ?? []) {
            if (child.status !== 'CANCELLED') ids.add(child.id);
        }
    }
    return [...ids];
}

export function pooledPoTotals(order: {
    items_subtotal: number | string;
    vat_amount: number | string;
    shipping_fee: number | string;
    total_amount: number | string;
}) {
    return {
        preVatAmount: Number(order.items_subtotal || 0),
        vatAmount: Number(order.vat_amount || 0),
        shippingFee: Number(order.shipping_fee || 0),
        totalAmount: Number(order.total_amount || 0),
    };
}

export function selectedSupplierIds(rows: { supplier_id?: number; supplier?: { id: number } }[]) {
    return [...new Set(rows.map(row => Number(row.supplier_id || row.supplier?.id)).filter(Boolean))];
}
