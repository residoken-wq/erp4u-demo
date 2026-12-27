const statuses: Record<string, { color: string; label: string }> = {
    LEAD: { color: 'geekblue', label: 'Khách tiềm năng' },
    QUOTATION: { color: 'orange', label: 'Báo giá' },
    SO_PENDING: { color: 'processing', label: 'Chờ xác nhận' },
    SO_CONFIRMED: { color: 'blue', label: 'Đã xác nhận' },
    SAMPLE_APPROVED: { color: 'cyan', label: 'Đã duyệt mẫu' },
    DEPOSITED: { color: 'purple', label: 'Đã cọc' },
    PLANNED: { color: 'geekblue', label: 'Kế hoạch SX' },
    IN_PRODUCTION: { color: 'blue', label: 'Đang SX' },
    MANUFACTURING_COMPLETED: { color: 'gold', label: 'Xong SX' },
    COMPLETED: { color: 'success', label: 'Hoàn thành' },
    DELIVERED: { color: 'geekblue', label: 'Đã giao' },
    PARTIAL_DELIVERY: { color: 'cyan', label: 'Giao một phần' },
    CANCELLED: { color: 'error', label: 'Đã huỷ' },
};

export function salesOrderStatus(status: string) {
    return Object.prototype.hasOwnProperty.call(statuses, status) ? statuses[status] : { color: 'default', label: 'Chưa xác định' };
}

export function salesOrderStatusOptions(codes: readonly string[] = Object.keys(statuses)) {
    return codes.map(value => ({ value, label: salesOrderStatus(value).label }));
}
