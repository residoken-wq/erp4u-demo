interface InventoryValuationItem {
    product_type?: string;
    quantity_in_stock?: number | string;
    cost_price?: number | string;
    cost_per_unit?: number | string;
}

export function inventoryStockValue(item: InventoryValuationItem): number {
    if (item.product_type === 'COMBO') return 0;
    return Number(item.quantity_in_stock || 0) * Number(item.cost_price || item.cost_per_unit || 0);
}
