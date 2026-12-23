export type ManualDiscountMode = 'PERCENT' | 'AMOUNT';

export interface ManualDiscountState {
    mode: ManualDiscountMode;
    input: number | null;
}

export const DEFAULT_MANUAL_DISCOUNT: ManualDiscountState = { mode: 'PERCENT', input: null };

/** Khi giỏ rỗng, chiết khấu tay phải về 0 và chế độ mặc định để không mang sang giỏ/khách khác. */
export function manualDiscountForCart(cartLength: number, current: ManualDiscountState): ManualDiscountState {
    if (cartLength > 0) return current;
    if (current.mode === DEFAULT_MANUAL_DISCOUNT.mode && current.input === null) return current;
    return { ...DEFAULT_MANUAL_DISCOUNT };
}
