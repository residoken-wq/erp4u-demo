export interface ComboPreviewItem {
    sku?: string;
    quantity?: number | string;
}

export interface ComboProductInfo {
    price: number;
    cost: number;
    product_type?: string;
}

export interface ComboPreviewMetrics {
    totalRefCost: number;
    totalRefSell: number;
    diff: number;
    profit: number;
}

/**
 * Compute temporary reference metrics in the Combo modal before server persistence.
 * Server recalculates and persists the authoritative cost_price.
 */
export function calculateComboPreviewMetrics(
    items: ComboPreviewItem[] | undefined,
    productMap: Record<string, ComboProductInfo>,
    officialBasePrice: number | string | undefined,
): ComboPreviewMetrics {
    const officialPrice = Number(officialBasePrice) || 0;
    let totalRefSell = 0;
    let totalRefCost = 0;

    for (const item of items || []) {
        if (item?.sku && item.quantity) {
            const info = productMap[item.sku];
            if (info) {
                const qty = Number(item.quantity);
                totalRefSell += qty * info.price;
                if (info.product_type !== 'SEMI_FINISHED') {
                    totalRefCost += qty * info.cost;
                }
            }
        }
    }

    const roundedRefCost = Math.round(totalRefCost);
    return {
        totalRefSell,
        totalRefCost: roundedRefCost,
        diff: officialPrice - totalRefSell,
        profit: officialPrice - roundedRefCost,
    };
}

/**
 * Build Combo save payload without client-calculated cost_price; backend owns cost_price.
 */
export function buildComboSavePayload(input: {
    sku: string;
    name: string;
    base_price: number | string;
}) {
    return {
        sku: input.sku,
        name: input.name,
        base_price: Number(input.base_price),
        product_type: 'COMBO',
        is_active: true,
    };
}

/**
 * Strip cost_price from product save payload for COMBO products (and when user lacks cost permission).
 */
export function prepareProductSavePayload<T extends Record<string, any>>(
    values: T,
    options: { canViewCost: boolean; editingProductType?: string },
): Record<string, any> {
    const payload: Record<string, any> = { ...values };
    const isCombo = (payload.product_type || options.editingProductType) === 'COMBO';
    if (!options.canViewCost || isCombo) {
        delete payload.cost_price;
    }
    if (!options.canViewCost) {
        delete payload.profit_margin;
    }
    return payload;
}
