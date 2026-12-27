export function needsStaffConfirmation(quote: { is_design_order?: boolean; has_verification_contact?: boolean }) {
    return !quote.is_design_order && quote.has_verification_contact === false;
}

interface PortalItem {
    product_name_real?: string | null;
    product?: { name?: string | null } | null;
    vat_content?: string | null;
    sku?: string | null;
}

export function portalProductName(item: PortalItem) {
    return [item.product_name_real, item.product?.name, item.vat_content, item.sku]
        .map(value => value?.trim())
        .find(value => value && value !== '-') || 'Chưa có tên sản phẩm';
}

const labels: Record<string, string> = {
    QUOTATION: 'Chờ bạn xác nhận',
    SO_PENDING: 'Đã chuyển thành đơn',
    SO_CONFIRMED: 'Đã xác nhận',
    CANCELLED: 'Đã hủy',
    DEPOSITED: 'Đã đặt cọc',
    SAMPLE_APPROVED: 'Đã duyệt mẫu',
    PLANNED: 'Đã lên kế hoạch sản xuất',
    IN_PRODUCTION: 'Đang sản xuất',
    MANUFACTURING_COMPLETED: 'Đã sản xuất xong',
    PARTIAL_DELIVERY: 'Đã giao một phần',
    DELIVERED: 'Đã giao hàng',
    COMPLETED: 'Đã hoàn tất',
    DEMO_SENT: 'Chờ bạn duyệt thiết kế',
    INFO_COLLECTED: 'Đã tiếp nhận thông tin',
    DESIGN_ASSIGNED: 'Đã phân công thiết kế',
    DESIGNING: 'Đang thiết kế',
    CUSTOMER_REVIEWING: 'Chờ bạn duyệt thiết kế',
    CUSTOMER_APPROVED: 'Đã duyệt thiết kế',
    SENT_TO_PRINT: 'Đã chuyển đi in',
    PRINTING: 'Đang in',
    PRINT_DONE: 'Đã in xong',
};

export function portalStatus(status: string, decision?: 'ACCEPT' | 'REJECT') {
    if (decision === 'REJECT' && status === 'CANCELLED') return 'Đã từ chối';
    if (decision === 'ACCEPT' && status === 'SO_PENDING') return 'Đã xác nhận';
    return labels[status] || 'Đang xử lý';
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?\d{8,15}$/;

/** Chỉ kiểm tra định dạng SĐT hoặc email ở client; việc đối chiếu thực hiện trên server. */
export function isValidPortalContactFormat(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (trimmed.includes('@')) {
        return EMAIL_PATTERN.test(trimmed);
    }
    const normalizedPhone = trimmed.replace(/[\s.\-()]/g, '');
    return PHONE_PATTERN.test(normalizedPhone);
}
