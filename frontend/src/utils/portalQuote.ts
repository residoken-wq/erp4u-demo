import { resolveOrderDisplayTotals } from './orderMoneyDisplay.ts';

export function needsStaffConfirmation(quote: { is_design_order?: boolean; has_verification_contact?: boolean }) {
    return !quote.is_design_order && quote.has_verification_contact === false;
}

export interface PortalPaymentLike {
    id?: number;
    date?: string;
    created_at?: string;
    amount?: number | string | null;
    type?: string;
    payment_kind?: string;
    status?: string;
    payment_return_reason?: string | null;
}

export function isReturnedPortalPayment(payment: PortalPaymentLike | null | undefined): boolean {
    if (!payment || payment.status !== 'DRAFT') return false;
    const reason = payment.payment_return_reason;
    return typeof reason === 'string' ? reason.trim().length > 0 : Boolean(reason);
}

export function filterVisiblePortalPayments<T extends PortalPaymentLike>(payments: readonly T[] | null | undefined): T[] {
    if (!Array.isArray(payments)) return [];
    return payments.filter(p => !isReturnedPortalPayment(p));
}

export function portalPaymentStatusLabel(payment: PortalPaymentLike): string {
    if (payment.status === 'DRAFT') return 'Đang chờ xác nhận';
    if (payment.status === 'CANCELLED') return 'Đã hủy';
    if (payment.payment_kind === 'REFUND' || payment.type === 'EXPENSE') return 'Đã hoàn';
    return 'Đã thu';
}

export function resolvePortalPaymentState(data: any) {
    const visiblePayments = filterVisiblePortalPayments<PortalPaymentLike>(data?.payments);
    const pendingDrafts = visiblePayments.filter(
        p => p?.status === 'DRAFT' && p?.type !== 'EXPENSE' && p?.payment_kind !== 'REFUND',
    );
    const pendingAmount = Math.round(
        pendingDrafts.reduce((sum, p) => sum + Math.max(0, Number(p?.amount) || 0), 0),
    );
    const totalAmount = resolveOrderDisplayTotals(data || {}).totalAmount;
    const paidAmount = Math.round(Number(data?.paid_amount) || 0);
    const depositAmount = Math.round(Number(data?.deposit_amount) || 0);
    // Máy chủ đã trừ hàng trả; không đòi lại tiền của phần khách đã trả hàng.
    const serverRemaining = data?.remaining_amount == null ? Infinity : Math.round(Number(data.remaining_amount) || 0);
    const remaining = Math.max(0, Math.min(totalAmount - paidAmount, serverRemaining));
    const payableAfterPending = Math.max(0, remaining - pendingAmount);

    let qrAmount = payableAfterPending;
    if (payableAfterPending <= 0 || data?.status === 'CANCELLED') {
        qrAmount = 0;
    } else if (pendingAmount === 0 && paidAmount === 0 && depositAmount > 0) {
        qrAmount = Math.min(depositAmount, payableAfterPending);
    }

    return {
        visiblePayments,
        pendingDrafts,
        pendingAmount,
        totalAmount,
        paidAmount,
        depositAmount,
        remaining,
        payableAfterPending,
        qrAmount,
    };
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
