// Hàm thuần cho Bảng giá (thử giá) và Khuyến mãi (ví dụ áp dụng, cảnh báo trùng).
// Logic giảm giá khớp backend `sales.service.ts` (checkout): % bị kẹp 0..100, số tiền cố định >= 0,
// giảm tối đa bằng tổng tiền hàng đủ điều kiện; MIN_QTY tính trên SP đủ điều kiện; MIN_ORDER_VALUE so với tổng đơn.

export interface PriceRuleLike {
    product_sku: string;
    price_100?: number | string | null;
    price_50?: number | string | null;
    price_30?: number | string | null;
    min_price?: number | string | null;
    min_margin?: number | string | null;
}

export interface PriceListLike {
    id: number;
    name: string;
    valid_from: string;
    valid_to: string;
    is_active: boolean;
}

export interface PriceTier {
    minQty: number;
    price: number;
}

const toNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

/** Bậc giá theo số lượng tối thiểu tăng dần (30 / 50 / 100); bỏ bậc chưa nhập hoặc giá <= 0. */
export function getRuleTiers(rule: PriceRuleLike): PriceTier[] {
    const raw: PriceTier[] = [
        { minQty: 30, price: toNum(rule.price_30) ?? 0 },
        { minQty: 50, price: toNum(rule.price_50) ?? 0 },
        { minQty: 100, price: toNum(rule.price_100) ?? 0 },
    ];
    return raw.filter(t => t.price > 0).sort((a, b) => a.minQty - b.minQty);
}

const ymd = (d: string): string => String(d).slice(0, 10);

export function isWithinValidity(list: Pick<PriceListLike, 'valid_from' | 'valid_to'>, date: string): boolean {
    return ymd(list.valid_from) <= date && date <= ymd(list.valid_to);
}

export type PriceTrialReason = 'OK' | 'INACTIVE' | 'OUT_OF_VALIDITY' | 'NO_RULE' | 'BELOW_MIN_TIER';

export interface PriceTrialResult {
    applied: boolean;
    reason: PriceTrialReason;
    message: string;
    tier?: PriceTier;
    unitPrice?: number;
    lineTotal?: number;
    minPrice?: number | null;
    belowMinPrice?: boolean;
}

/**
 * Chọn bậc giá: bậc có SL tối thiểu lớn nhất mà <= số lượng. Dưới bậc thấp nhất => không có bậc.
 * Lưu ý: hiện chưa có luồng lập đơn nào tự lấy giá từ bảng giá; đây là logic xem thử theo ý nghĩa các cột.
 */
export function selectPriceTier(
    list: PriceListLike,
    rule: PriceRuleLike | undefined,
    quantity: number,
    date: string,
): PriceTrialResult {
    if (!list.is_active) return { applied: false, reason: 'INACTIVE', message: 'Bảng giá đang dừng, không áp dụng.' };
    if (!isWithinValidity(list, date)) {
        return { applied: false, reason: 'OUT_OF_VALIDITY', message: 'Ngày chọn nằm ngoài thời gian hiệu lực của bảng giá.' };
    }
    if (!rule) return { applied: false, reason: 'NO_RULE', message: 'Bảng giá chưa có quy tắc cho sản phẩm này.' };
    const tiers = getRuleTiers(rule);
    if (tiers.length === 0) return { applied: false, reason: 'NO_RULE', message: 'Quy tắc chưa có bậc giá nào.' };
    const matched = tiers.filter(t => quantity >= t.minQty).pop();
    if (!matched) {
        return {
            applied: false,
            reason: 'BELOW_MIN_TIER',
            message: `Số lượng ${quantity} chưa đạt bậc thấp nhất (từ ${tiers[0].minQty}).`,
        };
    }
    const minPrice = toNum(rule.min_price);
    return {
        applied: true,
        reason: 'OK',
        message: `Áp dụng bậc từ SL ${matched.minQty}.`,
        tier: matched,
        unitPrice: matched.price,
        lineTotal: matched.price * quantity,
        minPrice,
        belowMinPrice: minPrice !== null && matched.price < minPrice,
    };
}

// ---------------- Khuyến mãi ----------------

export type PromoDiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT' | 'BUY_X_GET_Y';

export interface PromoExampleInput {
    discountType: PromoDiscountType;
    discountValue: number;
    minQuantity?: number | null;
    minOrderValue?: number | null;
    exampleQty: number;
    exampleUnitPrice: number;
}

export interface PromoExampleResult {
    eligible: boolean;
    discount: number;
    subtotal: number;
    reasons: string[];
}

export function calcPromoExample(i: PromoExampleInput): PromoExampleResult {
    const subtotal = Math.round(i.exampleQty * i.exampleUnitPrice);
    const reasons: string[] = [];
    if (i.minQuantity && i.exampleQty < i.minQuantity) {
        reasons.push(`số lượng ${i.exampleQty} thấp hơn SL tối thiểu ${i.minQuantity}`);
    }
    if (i.minOrderValue && subtotal < i.minOrderValue) {
        reasons.push(`giá trị đơn ${subtotal} thấp hơn GT đơn tối thiểu ${i.minOrderValue}`);
    }
    if (i.discountType === 'BUY_X_GET_Y') {
        reasons.push('loại "Mua X tặng Y" chưa tự động áp dụng khi lập đơn, không tính được số tiền giảm');
    }
    if (reasons.length > 0) return { eligible: false, discount: 0, subtotal, reasons };
    let discount = 0;
    if (i.discountType === 'PERCENTAGE') {
        const pct = Math.max(0, Math.min(100, Number(i.discountValue) || 0));
        discount = Math.min(subtotal, Math.round((subtotal * pct) / 100));
    } else {
        discount = Math.min(subtotal, Math.max(0, Math.round(Number(i.discountValue) || 0)));
    }
    return { eligible: true, discount, subtotal, reasons: [] };
}

export interface PromoLike {
    id: number;
    name: string;
    is_active: boolean;
    start_date: string;
    end_date: string;
    applicable_customer_ids?: number[] | null;
    applicable_product_ids?: number[] | null;
}

const intersects = (a: number[], b: number[]): boolean => {
    // Mảng rỗng = tất cả => giao với mọi tập.
    if (a.length === 0 || b.length === 0) return true;
    return a.some(x => b.includes(x));
};

/** Các chương trình đang kích hoạt khác, giao nhau về thời gian + khách hàng + sản phẩm. Chỉ để cảnh báo. */
export function findOverlappingPromotions(draft: PromoLike, all: PromoLike[]): PromoLike[] {
    const s = ymd(draft.start_date);
    const e = ymd(draft.end_date);
    return all.filter(p =>
        p.id !== draft.id &&
        p.is_active &&
        ymd(p.start_date) <= e && s <= ymd(p.end_date) &&
        intersects(draft.applicable_customer_ids || [], p.applicable_customer_ids || []) &&
        intersects(draft.applicable_product_ids || [], p.applicable_product_ids || []),
    );
}
