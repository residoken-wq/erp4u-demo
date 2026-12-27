/** Tên hiển thị của đơn "Sản xuất nội bộ" (customer_id = -1 khi tạo): đơn đặt hàng vào tồn kho, không có khách, không có doanh thu. */
export const INTERNAL_PRODUCTION_CUSTOMER_NAME = 'Sản Xuất Nội Bộ';

/** Đơn sản xuất nội bộ: không gắn khách hàng và mang tên khách quy ước. */
export function isInternalProductionOrder(order: { customer?: unknown; customer_id?: number | null; customer_name?: string | null } | null | undefined): boolean {
    if (!order) return false;
    const hasCustomer = order.customer != null || (order.customer_id != null && Number(order.customer_id) > 0);
    return !hasCustomer && String(order.customer_name ?? '').trim() === INTERNAL_PRODUCTION_CUSTOMER_NAME;
}
