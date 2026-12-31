import { GoneException } from '@nestjs/common';

const DAY = 86_400_000;
const SUPPLIER_DAYS = 180;
const CANDIDATE_DAYS = 90;
export const QC_LIMIT = 5;

export function supplierExpiry(issued: Date) {
    return new Date(new Date(issued).getTime() + SUPPLIER_DAYS * DAY);
}

export function orderExpiry(po: { status: string; portal_issued_at: Date }) {
    return ['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(po.status)
        ? supplierExpiry(po.portal_issued_at) : null;
}

export function candidateExpired(updated: Date, now: number) {
    return now >= new Date(updated).getTime() + CANDIDATE_DAYS * DAY;
}

export function expiredLink(candidate = false) {
    return new GoneException({
        code: 'PORTAL_LINK_EXPIRED',
        message: candidate
            ? 'Link đã hết hạn. Vui lòng liên hệ bộ phận tuyển dụng để nhận link mới.'
            : 'Link đã hết hạn. Vui lòng liên hệ người phụ trách mua hàng để nhận link mới.',
    });
}

export function assertPortalActive(expiry: Date | null, now: number) {
    if (expiry && now >= expiry.getTime()) throw expiredLink();
}

export function qcRemaining(info: any, id: number) {
    return Math.max(0, QC_LIMIT + (info?.qc_extra?.[id] ?? 0) - (info?.qc_submissions?.[id] ?? 0));
}
