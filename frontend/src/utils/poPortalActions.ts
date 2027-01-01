export const PO_DRAFT_NOT_SENT_NOTICE =
    'Đơn hàng chưa được gửi chính thức. Vui lòng liên hệ người phụ trách mua hàng.';

export const PO_DRAFT_STAFF_REMINDER =
    'Đơn còn nháp: nhà cung cấp xem được nhưng chưa xác nhận được. Chuyển “Trạng thái” sang “Đã gửi NCC” trước khi gửi link.';

/** Nhà cung cấp chỉ xác nhận/từ chối được đơn đã gửi (SENT). */
export const canSupplierConfirmOrReject = (status?: string | null): boolean => status === 'SENT';

export const showPoDraftNotice = (status?: string | null): boolean => status === 'DRAFT';

export const showPoDraftStaffReminder = (status?: string | null): boolean => status === 'DRAFT';

export const draftNeedsSupplier = (status?: string | null, supplierId?: number | null): boolean =>
    status === 'DRAFT' && !supplierId;
