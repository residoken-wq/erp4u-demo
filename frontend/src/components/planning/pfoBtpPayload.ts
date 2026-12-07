export interface PoSemiFinishedProductDto {
    id: string;
    product_id: number;
    btp_code: string;
    btp_name: string;
    product_name?: string;
    output_quantity: number;
    unit: string;
    components: any[];
    [key: string]: any;
}

/**
 * Extracts normalized numeric BTP product IDs from a PO's semi_finished_products field.
 */
export function extractBtpProductIds(semiFinishedProducts: unknown): number[] {
    if (!Array.isArray(semiFinishedProducts)) return [];
    const ids: number[] = [];
    for (const item of semiFinishedProducts) {
        const rawId = typeof item === 'object' && item !== null ? (item as any).product_id : item;
        const id = Number(rawId);
        if (Number.isInteger(id) && id > 0 && !ids.includes(id)) {
            ids.push(id);
        }
    }
    return ids;
}

/**
 * Builds the semi_finished_products payload for PUT /purchasing/:id,
 * preserving existing BTP configurations (such as components) when already assigned.
 */
export function buildPoSemiFinishedProductsPayload(
    selectedBtpIds: number[],
    availableBtps: any[],
    existingBtps: unknown = [],
): PoSemiFinishedProductDto[] {
    const existingList = Array.isArray(existingBtps) ? existingBtps : [];
    const existingByProductId = new Map<number, any>();
    for (const item of existingList) {
        if (item && typeof item === 'object' && item.product_id != null) {
            const id = Number(item.product_id);
            if (Number.isInteger(id) && id > 0) {
                existingByProductId.set(id, item);
            }
        }
    }

    const availableByProductId = new Map<number, any>();
    for (const btp of availableBtps || []) {
        const id = Number(btp?.product_id);
        if (Number.isInteger(id) && id > 0) {
            availableByProductId.set(id, btp);
        }
    }

    return selectedBtpIds
        .map((rawId) => Number(rawId))
        .filter((id) => Number.isInteger(id) && id > 0)
        .map((productId) => {
            const existing = existingByProductId.get(productId);
            if (existing) return existing;

            const btp = availableByProductId.get(productId);
            const sku = btp?.product?.sku || `SP-${productId}`;
            const name = btp?.product?.name || btp?.material_name || sku;
            const plannedQty = Number(btp?.planned_quantity);
            return {
                id: `btp-${productId}`,
                product_id: productId,
                btp_code: sku,
                btp_name: name,
                product_name: name,
                output_quantity: Number.isFinite(plannedQty) && plannedQty > 0 ? plannedQty : 1,
                unit: btp?.product?.unit || btp?.unit || 'cái',
                components: [],
            };
        });
}
