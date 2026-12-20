export function buildDriverNote(
    count: number,
    spec: string,
    orderCode?: string | null,
    note?: string | null,
): string {
    const code = orderCode?.trim();
    const description = spec ? `(${spec})` : 'hàng sản phẩm mẫu';
    return `Giao ${count} kiện ${description}${code ? ` - Đơn ${code}` : ''}. ${note || ''}`.trim();
}

export function defaultShippingRemarks(orderCode?: string | null): string {
    const code = orderCode?.trim();
    return code ? `Giao hàng đơn ${code}` : 'Giao hàng';
}
