/** Tên hiển thị của đơn "Sản xuất nội bộ" (customer_id = -1 khi tạo): đơn đặt hàng vào tồn kho, không có khách, không có doanh thu. */
export const INTERNAL_PRODUCTION_CUSTOMER_NAME = 'Sản Xuất Nội Bộ';
export const INTERNAL_PRODUCTION_CUSTOMER_PARAM = 'internalProductionCustomerName';

/** Đơn sản xuất nội bộ: không gắn khách hàng và mang tên khách quy ước. */
export function isInternalProductionOrder(order: { customer?: unknown; customer_id?: number | null; customer_name?: string | null } | null | undefined): boolean {
    if (!order) return false;
    const hasCustomer = order.customer != null || (order.customer_id != null && Number(order.customer_id) > 0);
    return !hasCustomer && String(order.customer_name ?? '').trim() === INTERNAL_PRODUCTION_CUSTOMER_NAME;
}

/** Điều kiện SQL loại đơn "Sản xuất nội bộ" cho TypeORM QueryBuilder (`:param`) hoặc raw SQL (`$N`). */
export function excludeInternalProductionSql(
    alias: string,
    paramRef = `:${INTERNAL_PRODUCTION_CUSTOMER_PARAM}`,
): string {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) {
        throw new Error(`Invalid SQL alias: ${alias}`);
    }
    if (!/^(:[a-zA-Z_][a-zA-Z0-9_]*|\$[1-9][0-9]*)$/.test(paramRef)) {
        throw new Error(`Invalid SQL parameter ref: ${paramRef}`);
    }
    return `NOT (${alias}.customer_id IS NULL AND TRIM(COALESCE(${alias}.customer_name, '')) = ${paramRef})`;
}
