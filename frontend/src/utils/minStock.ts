/** Phần thuần cho "Tồn tối thiểu" và tab "Hết và sắp hết". */

export const MIN_STOCK_HINT = 'Để trống nếu không theo dõi. Hệ thống báo khi tồn bằng hoặc dưới mức này.';
export const LOW_STOCK_TAB_KEY = 'LOW_STOCK';
export const LOW_STOCK_PATH = '/inventory?tab=LOW_STOCK';
export const LOW_STOCK_PAGE_SIZE = 20;

/** Giá trị ô nhập -> giá trị gửi: trống/không hợp lệ/âm = null; làm tròn 2 số lẻ. */
export function normalizeMinStockInput(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * 100) / 100;
}

/**
 * Bảo đảm min_stock luôn có trong dữ liệu gửi (xoá trắng => null, không bị bỏ).
 * `editing` là bản ghi đang sửa: bản ghi nạp thiếu trường này mà ô còn trống thì không gửi, tránh xoá mức đang lưu.
 */
export function withMinStockForSave<T extends Record<string, any>>(
    values: T,
    opts: { isCombo?: boolean; editing?: Record<string, any> | null } = {},
): Record<string, any> {
    const out: Record<string, any> = { ...values };
    const unknownCurrent = !!opts.editing && opts.editing.min_stock === undefined && out.min_stock === undefined;
    if (opts.isCombo || unknownCurrent) {
        delete out.min_stock;
        return out;
    }
    out.min_stock = normalizeMinStockInput(out.min_stock);
    return out;
}

export function formatMinStock(value: number | string | null | undefined): string {
    const n = normalizeMinStockInput(value);
    return n === null ? 'Chưa đặt' : n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

export function formatQty(value: number | string | null | undefined): string {
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : '0';
}

export function lowStockTypeLabel(itemType: string): string {
    return itemType === 'MATERIAL' ? 'Nguyên phụ liệu' : 'Sản phẩm';
}

export function lowStockParams(state: { page: number; limit?: number; search?: string }): Record<string, string | number> {
    const params: Record<string, string | number> = {
        page: Math.max(1, Math.floor(state.page) || 1),
        limit: Math.min(100, Math.max(1, Math.floor(state.limit ?? LOW_STOCK_PAGE_SIZE) || LOW_STOCK_PAGE_SIZE)),
    };
    const search = (state.search ?? '').trim();
    if (search) params.search = search;
    return params;
}
