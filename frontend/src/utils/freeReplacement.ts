export const FREE_REPLACEMENT_REQUIRED_CODE = 'FREE_REPLACEMENT_REQUIRED';

export const FREE_REPLACEMENT_RULE_TEXT =
    'Đơn này đã giao đủ số đặt và khách đã trả hàng. Hàng đổi có tính tiền: lập đơn bán mới. Hàng bảo hành miễn phí: xác nhận xuất miễn phí.';

/** Nhận biết lỗi 400 yêu cầu xác nhận bảo hành miễn phí từ API tạo phiếu giao. */
export function isFreeReplacementRequiredError(error: unknown): boolean {
    const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | null | undefined)?.response;
    return response?.status === 400 && response?.data?.code === FREE_REPLACEMENT_REQUIRED_CODE;
}

/** Tổng số lượng của một SKU, cộng cả khi SKU nằm trên nhiều dòng. */
export function sumSkuQuantity(
    items: ReadonlyArray<{ sku?: string; quantity?: number | string }> | null | undefined, sku: string,
): number {
    return (items || []).reduce((sum, item) => item.sku === sku ? sum + Number(item.quantity || 0) : sum, 0);
}

// Số đã giao và chờ xuất không bao gồm phiếu đang sửa.
export function freeReplacementMax(ordered: number, committed: number, returned: number): number {
    const remaining = Math.max(0, ordered - committed);
    const replaced = Math.max(0, committed - ordered);
    return remaining + Math.max(0, returned - replaced);
}
