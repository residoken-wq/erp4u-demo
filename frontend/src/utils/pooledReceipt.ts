export interface PooledPoDetailLine {
    po_code?: string;
    child_po_id?: number;
    po_item_id?: number | null;
    material_id?: number | null;
    product_id?: number | null;
    quantity?: number;
    delivered?: number;
    draft_quantity?: number;
    remaining?: number;
}

export interface PooledAggregatedItem {
    id?: string | number;
    material_id?: number | null;
    material?: { id?: number } | null;
    product_id?: number | null;
    product?: { id?: number } | null;
    description?: string;
    po_details?: PooledPoDetailLine[];
}

export interface PooledReceiptDraftLine {
    po_item_id: number;
    material_id?: number;
    product_id?: number;
    quantity: number;
}

/**
 * Tính danh sách dòng phiếu nhập kho cho PO gộp từ `po_details` của `/purchasing/pooled/:id/aggregate`.
 * Mỗi dòng trả về gắn `po_item_id` thật của PO con và số lượng còn lại.
 */
export function buildPooledReceiptItems(aggItems: PooledAggregatedItem[]): PooledReceiptDraftLine[] {
    const result: PooledReceiptDraftLine[] = [];
    for (const item of aggItems || []) {
        const details = Array.isArray(item?.po_details) ? item.po_details : [];
        for (const detail of details) {
            const ordered = Number(detail?.quantity || 0);
            const delivered = Number(detail?.delivered || 0);
            const draftQty = Number(detail?.draft_quantity || 0);
            const rawRemaining =
                detail?.remaining !== undefined && detail?.remaining !== null
                    ? Number(detail.remaining)
                    : ordered - delivered - draftQty;
            const remainingQty = Math.max(0, Math.round(rawRemaining * 100) / 100);
            if (remainingQty <= 0) continue;

            const poItemId = Number(detail?.po_item_id);
            if (!Number.isInteger(poItemId) || poItemId <= 0) {
                const label = item?.description || detail?.po_code || 'PO con';
                throw new Error(
                    `Không xác định được dòng PO con cho "${label}". Vui lòng tải lại hoặc nhập kho theo từng PO con.`,
                );
            }

            const materialId = Number(detail?.material_id ?? item?.material?.id ?? item?.material_id ?? 0);
            const productId = Number(detail?.product_id ?? item?.product?.id ?? item?.product_id ?? 0);

            result.push({
                po_item_id: poItemId,
                ...(materialId > 0 ? { material_id: materialId } : {}),
                ...(productId > 0 ? { product_id: productId } : {}),
                quantity: remainingQty,
            });
        }
    }
    return result;
}
