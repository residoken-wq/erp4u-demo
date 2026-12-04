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

const BLOCKED_PURCHASE_RETURN_PO_STATUSES = ['DRAFT', 'SENT', 'CANCELLED'];
const ALLOWED_MATERIAL_RETURN_GI_STATUSES = ['CONFIRMED', 'DELIVERED'];

/**
 * Q4 = A: Cho phép lập phiếu trả hàng NCC kể cả khi PO đã DELIVERED / COMPLETED;
 * chỉ chặn khi PO đang ở DRAFT / SENT / CANCELLED hoặc chưa có PNK COMPLETED.
 */
export function getVendorReturnBlockReason(
    poStatus?: string | null,
    hasCompletedReceipt?: boolean,
): string | null {
    if (!poStatus) {
        return 'Không xác định được trạng thái đơn mua hàng';
    }
    if (BLOCKED_PURCHASE_RETURN_PO_STATUSES.includes(poStatus)) {
        return `Không thể trả hàng cho PO đang ở trạng thái ${poStatus}`;
    }
    if (hasCompletedReceipt === false) {
        return 'PO chưa có phiếu nhập kho đã hoàn tất (COMPLETED)';
    }
    return null;
}

export function canCreateVendorReturnForPo(
    poStatus?: string | null,
    hasCompletedReceipt?: boolean,
): boolean {
    return getVendorReturnBlockReason(poStatus, hasCompletedReceipt) === null;
}

/**
 * S5 / RETURN-DESIGN2: Chỉ cho phép nhập hoàn NPL từ phiếu xuất gia công đã xác nhận (CONFIRMED | DELIVERED).
 */
export function getMaterialReturnBlockReason(
    giStatus?: string | null,
    giType?: string | null,
): string | null {
    if (giType && giType !== 'OUTSOURCING') {
        return 'Chỉ hỗ trợ nhập hoàn NPL từ phiếu xuất gia công (OUTSOURCING)';
    }
    if (!giStatus || !ALLOWED_MATERIAL_RETURN_GI_STATUSES.includes(giStatus)) {
        return 'Chỉ nhập hoàn NPL khi phiếu xuất đã xác nhận hoặc đã giao nhà gia công';
    }
    return null;
}

export function canCreateMaterialReturnForIssue(
    giStatus?: string | null,
    giType?: string | null,
): boolean {
    return getMaterialReturnBlockReason(giStatus, giType) === null;
}

export type PurchaseReturnGuardAction =
    | 'edit'
    | 'submit'
    | 'confirm_stock'
    | 'settle'
    | 'cancel'
    | 'delete';

/**
 * Lý do chặn thao tác trên phiếu trả hàng NCC theo trạng thái chứng từ (null nếu hợp lệ).
 */
export function getPurchaseReturnActionBlockReason(
    returnStatus?: string | null,
    action?: PurchaseReturnGuardAction,
): string | null {
    if (!returnStatus || !action) return 'Thiếu thông tin trạng thái phiếu trả';
    switch (action) {
        case 'edit':
        case 'submit':
        case 'delete':
            return returnStatus === 'DRAFT'
                ? null
                : `Chỉ thao tác được khi phiếu ở trạng thái Nháp (hiện tại: ${returnStatus})`;
        case 'confirm_stock':
            return returnStatus === 'PENDING_STOCK'
                ? null
                : `Chỉ Kho xác nhận được khi phiếu ở trạng thái Chờ Kho xác nhận (hiện tại: ${returnStatus})`;
        case 'settle':
            return returnStatus === 'STOCK_CONFIRMED'
                ? null
                : `Chỉ Kế toán chốt được khi Kho đã xác nhận xuất/nhập (hiện tại: ${returnStatus})`;
        case 'cancel':
            return returnStatus === 'DRAFT' || returnStatus === 'PENDING_STOCK'
                ? null
                : 'Không thể hủy phiếu đã qua bước xác nhận kho';
        default:
            return null;
    }
}

const POST_PRODUCTION_PFO_STATUSES = ['READY_TO_SHIP', 'RECEIVING', 'RECONCILIATION', 'CLOSED'];
const VALID_PFO_STATUSES = [
    'DRAFT',
    'PENDING_APPROVAL',
    'WAITING_VENDOR',
    'MATERIAL_PREP',
    'IN_PRODUCTION',
    'QC',
    ...POST_PRODUCTION_PFO_STATUSES,
];

/**
 * R4: Lý do chặn chuyển trạng thái Lệnh SX (PFO) trên Kanban / API (null nếu cho phép).
 */
export function getPfoStatusTransitionBlockReason(
    targetStatus?: string | null,
    pxks: Array<{ status?: string | null; code?: string | null }> = [],
): string | null {
    if (!targetStatus || !VALID_PFO_STATUSES.includes(targetStatus)) {
        if (targetStatus === 'CANCELLED') {
            return 'Không thể kéo Lệnh SX vào cột Hủy (trạng thái hủy được đồng bộ từ Đơn hàng)';
        }
        return `Trạng thái Lệnh SX không hợp lệ: ${targetStatus || '(trống)'}`;
    }
    if (POST_PRODUCTION_PFO_STATUSES.includes(targetStatus)) {
        const draftPxks = (pxks || []).filter(p => p?.status === 'DRAFT');
        if (draftPxks.length > 0) {
            const codes = draftPxks.map(p => p.code).filter(Boolean).join(', ');
            return `Không thể chuyển Lệnh SX sang ${targetStatus}: còn phiếu xuất NPL nháp${codes ? ` (${codes})` : ''} — vui lòng xác nhận hoặc xóa trước.`;
        }
    }
    return null;
}
