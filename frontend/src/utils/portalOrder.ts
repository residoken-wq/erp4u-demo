// Mirror src/public/portal-write.dto.ts. Zero removes a line before submission.
export const MAX_PORTAL_QUANTITY = 1_000_000;

export function portalHeader(status: string | undefined, design: boolean, hasReceipt: boolean) {
    const quote = !design && (!status || status === 'QUOTATION' || status === 'CANCELLED' || hasReceipt);
    return {
        title: design ? 'Đơn thiết kế' : quote ? 'Báo giá' : 'Đơn hàng',
        dateLabel: quote ? 'Ngày báo giá' : 'Ngày lập',
    };
}

export function portalNoteError(note: string) {
    return Array.from(note).length > 2000 ? 'Ghi chú tối đa 2.000 ký tự.' : '';
}

export function portalQuantityError(quantity: number, custom = false) {
    if (custom && (!Number.isInteger(quantity) || quantity < 1)) {
        return 'Số lượng phải là số nguyên dương.';
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > MAX_PORTAL_QUANTITY) {
        return 'Số lượng phải lớn hơn 0 và tối đa 1.000.000.';
    }
    return '';
}

export function portalLineError(count: number) {
    return count > 200 ? 'Chỉ được gửi tối đa 200 dòng.' : '';
}

export function validatePortalCart(cart: Record<string, number>) {
    const lines = Object.entries(cart).filter(([, qty]) => qty !== 0);
    const lineError = portalLineError(lines.length);
    const errors = new Map<string, string>();
    for (const [sku, qty] of lines) {
        const error = portalQuantityError(qty);
        if (error) errors.set(sku, error);
    }
    return { errors, lineError, invalid: !!lineError || errors.size > 0 };
}

/** Nối thêm trang đơn hàng mới vào danh sách hiện có, bỏ trùng theo id và giữ thứ tự. */
export function mergePortalOrders<T extends { id: number }>(existing: T[], incoming: T[]): T[] {
    const seen = new Set(existing.map((o) => o.id));
    const merged = [...existing];
    for (const order of incoming) {
        if (!seen.has(order.id)) {
            seen.add(order.id);
            merged.push(order);
        }
    }
    return merged;
}
