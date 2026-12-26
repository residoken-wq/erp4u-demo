const statuses: Record<string, { color: string; label: string }> = {
    LEAD: { color: 'geekblue', label: 'Khách tiềm năng' },
    QUOTATION: { color: 'orange', label: 'Báo Giá' },
    SO_PENDING: { color: 'processing', label: 'Mới' },
    SAMPLE_APPROVED: { color: 'cyan', label: 'Đã Duyệt' },
    DEPOSITED: { color: 'purple', label: 'Đã Cọc' },
    PLANNED: { color: 'geekblue', label: 'Kế Hoạch SX' },
    IN_PRODUCTION: { color: 'blue', label: 'Đang SX' },
    MANUFACTURING_COMPLETED: { color: 'gold', label: 'Xong SX' },
    COMPLETED: { color: 'success', label: 'Hoàn Thành' },
    DELIVERED: { color: 'geekblue', label: 'Đã Giao' },
    PARTIAL_DELIVERY: { color: 'cyan', label: 'Giao 1 Phần' },
    CANCELLED: { color: 'error', label: 'Hủy' },
};

export function salesOrderStatus(status: string) {
    return statuses[status] ?? { color: 'default', label: 'Chưa xác định' };
}
