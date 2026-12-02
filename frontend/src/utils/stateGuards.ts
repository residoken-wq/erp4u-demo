const EXPORTED_DELIVERY_STATUSES = ['SHIPPED', 'COMPLETED', 'DELIVERING', 'DELIVERED'];
const UNEXPORTED_DELIVERY_STATUSES = ['DRAFT', 'PENDING_EXPORT'];
const ALLOWED_RECEIPT_PO_STATUSES = ['CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'];
const BLOCKED_GI_PO_STATUSES = ['DRAFT', 'COMPLETED', 'CANCELLED'];
const BLOCKED_GI_PFO_STATUSES = ['READY_TO_SHIP', 'RECEIVING', 'RECONCILIATION', 'CLOSED'];

/**
 * S1 = A: Lý do chặn xóa phiếu giao hàng (null nếu cho phép).
 */
export function getDeliveryDeleteBlockReason(orderStatus?: string | null, deliveryStatus?: string | null): string | null {
    if (deliveryStatus && EXPORTED_DELIVERY_STATUSES.includes(deliveryStatus)) {
        return 'Phiếu đã xuất kho — lập phiếu trả hàng';
    }
    if (orderStatus === 'COMPLETED') {
        return 'Không thể xóa phiếu xuất kho khi đơn hàng đã hoàn thành';
    }
    if (orderStatus === 'CANCELLED' && (!deliveryStatus || !UNEXPORTED_DELIVERY_STATUSES.includes(deliveryStatus))) {
        return 'Chỉ được xóa phiếu ở trạng thái chờ xuất khi đơn hàng đã hủy';
    }
    return null;
}

/**
 * S1 = A: Lý do chặn sửa phiếu giao hàng (null nếu cho phép).
 */
export function getDeliveryEditBlockReason(orderStatus?: string | null): string | null {
    if (orderStatus === 'CANCELLED') {
        return 'Không thể sửa phiếu giao hàng khi đơn hàng đã hủy';
    }
    if (orderStatus === 'COMPLETED') {
        return 'Không thể sửa phiếu giao hàng khi đơn hàng đã hoàn thành';
    }
    if (orderStatus === 'QUOTATION') {
        return 'Không thể sửa phiếu giao hàng khi đơn hàng đang ở trạng thái Báo giá';
    }
    return null;
}

/**
 * S1 = A: Có khóa chỉnh sửa danh sách SP / trạng thái trong modal sửa phiếu giao hay không.
 */
export function isDeliveryItemsEditLocked(orderStatus?: string | null, deliveryStatus?: string | null): boolean {
    if (orderStatus === 'DELIVERED' || orderStatus === 'COMPLETED' || orderStatus === 'CANCELLED') {
        return true;
    }
    return Boolean(deliveryStatus && EXPORTED_DELIVERY_STATUSES.includes(deliveryStatus));
}

/**
 * S4 = A: Lý do chặn xác nhận nhập kho theo trạng thái PO (null nếu cho phép).
 */
export function getGoodsReceiptConfirmBlockReason(poStatus?: string | null): string | null {
    if (!poStatus) return null; // Phiếu nhập không gắn PO giữ nguyên hành vi hiện tại
    if (!ALLOWED_RECEIPT_PO_STATUSES.includes(poStatus)) {
        return `Không thể nhập kho: PO đang ở trạng thái ${poStatus} (chỉ cho phép khi PO ở CONFIRMED, ORDERED hoặc PARTIAL_DELIVERED)`;
    }
    return null;
}

/**
 * S5 = A: Lý do chặn sửa/xác nhận/đánh dấu đã giao/liên kết phiếu xuất NPL theo PFO & PO (null nếu cho phép).
 */
export function getGoodsIssueParentBlockReason(pfoStatus?: string | null, poStatus?: string | null): string | null {
    if (poStatus && BLOCKED_GI_PO_STATUSES.includes(poStatus)) {
        return `Không thể thao tác: PO liên kết đang ở trạng thái ${poStatus}`;
    }
    if (pfoStatus && BLOCKED_GI_PFO_STATUSES.includes(pfoStatus)) {
        return `Không thể thao tác: Lệnh SX (PFO) đã qua giai đoạn sản xuất (${pfoStatus})`;
    }
    return null;
}

/**
 * S5 = A: Lý do chặn xóa phiếu xuất NPL (null nếu cho phép).
 */
export function getGoodsIssueDeleteBlockReason(giStatus?: string | null): string | null {
    if (giStatus === 'CONFIRMED' || giStatus === 'DELIVERED') {
        return 'Phiếu đã xuất — lập phiếu nhập hoàn trả NPL';
    }
    if (giStatus && giStatus !== 'DRAFT') {
        return 'Chỉ xóa được phiếu nháp';
    }
    return null;
}
