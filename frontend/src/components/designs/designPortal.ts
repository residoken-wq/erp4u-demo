export interface DesignLinkOrder {
    uuid?: string | null;
    customer_id?: number | null;
    customer?: { id?: number | null } | null;
}

export const DESIGN_LINK_NO_CUSTOMER_WARNING =
    'Đơn thiết kế chưa gắn khách hàng nên khách không thể duyệt mẫu qua link. Hãy gắn khách hàng trước khi gửi.';

export function buildDesignPortalLink(origin: string, uuid?: string | null): string | null {
    const id = typeof uuid === 'string' ? uuid.trim() : '';
    if (!id) return null;
    return `${origin.replace(/\/+$/, '')}/portal/quote/${encodeURIComponent(id)}`;
}

export function designLinkWarning(order: DesignLinkOrder | null | undefined): string | null {
    const customerId = order?.customer_id ?? order?.customer?.id;
    return customerId ? null : DESIGN_LINK_NO_CUSTOMER_WARNING;
}
