import { createHash } from 'crypto';
import { todayVN } from '../common/business-date';

/** Khoá do server ghi trong contract_variables của hợp đồng (người dùng không được gài/xoá tuỳ ý). */
export const SERVER_CONTRACT_VAR_KEYS = ['contract_code', 'contract_order_hash'] as const;

/**
 * Danh sách cho phép các biến hợp đồng hiển thị cho khách trên portal.
 * Mọi khoá khác (client_request_id, promotion_*, price_overridden, biến nội bộ...) bị loại.
 */
export const PUBLIC_CONTRACT_VAR_KEYS = [
    'is_contract_visible', 'include_product_list', 'sign_date', 'contract_code', 'template_id', 'appendixImages',
] as const;

/**
 * Hợp đồng được hiển thị cho khách trên portal khi: có nội dung, không phải bản nháp và không bị tắt "Cho khách xem".
 * Giữ đúng điều kiện hiển thị của PortalQuotePage (cờ chưa đặt ⇒ hiển thị như dữ liệu cũ).
 */
export function isContractPublishable(quote: { contract_html?: unknown; contract_status?: unknown; contract_variables?: unknown } | null | undefined): boolean {
    if (!quote || typeof quote.contract_html !== 'string' || !quote.contract_html.trim()) return false;
    if (quote.contract_status === 'DRAFT') return false;
    const vars = quote.contract_variables;
    const visible = vars && typeof vars === 'object' && !Array.isArray(vars) ? (vars as Record<string, any>).is_contract_visible : undefined;
    return visible !== false;
}

export function filterPublicContractVariables(vars: unknown): Record<string, any> | null {
    if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return null;
    const out: Record<string, any> = {};
    for (const key of PUBLIC_CONTRACT_VAR_KEYS) {
        if ((vars as Record<string, any>)[key] !== undefined) out[key] = (vars as Record<string, any>)[key];
    }
    return out;
}

const num = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/**
 * Băm các trường đơn dùng để dựng hợp đồng (dòng hàng, số lượng, đơn giá, VAT, chiết khấu, phí ship, tổng)
 * để phát hiện đơn bị sửa sau khi lưu hợp đồng.
 */
export function computeContractOrderHash(order: any): string {
    const items = [...(order?.items || [])]
        .sort((a: any, b: any) => (num(a.position) - num(b.position)) || (num(a.id) - num(b.id)))
        .map((i: any) => [String(i.sku ?? ''), num(i.quantity), num(i.unit_price ?? i.price)]);
    const payload = JSON.stringify({
        items,
        vat_rate: num(order?.vat_rate),
        discount_rate: num(order?.discount_rate),
        discount_amount: num(order?.discount_amount),
        shipping_fee: num(order?.shipping_fee),
        total_amount: num(order?.total_amount),
    });
    return createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

/** Hợp đồng đã lưu nhưng đơn đã đổi so với lúc lưu. Hợp đồng cũ chưa có dấu băm thì không báo lệch. */
export function isContractStale(order: any): boolean {
    const vars = order?.contract_variables;
    if (!order?.contract_html || !vars || typeof vars !== 'object' || Array.isArray(vars)) return false;
    const saved = vars.contract_order_hash;
    if (typeof saved !== 'string' || !saved) return false;
    return saved !== computeContractOrderHash(order);
}

/** Số hợp đồng cố định: giữ số đã lưu; lần đầu nhận số hợp lệ từ client (cùng đơn) hoặc sinh TLG/<năm>-<id đơn>. */
export function resolveContractCode(orderId: number, saved: unknown, proposed: unknown, now: Date = new Date()): string {
    if (typeof saved === 'string' && saved.trim()) return saved;
    const pattern = new RegExp(`^TLG/\\d{4}-${orderId}$`);
    if (typeof proposed === 'string' && pattern.test(proposed)) return proposed;
    return `TLG/${todayVN(now).slice(0, 4)}-${orderId}`;
}
