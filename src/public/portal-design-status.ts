import { ConflictException } from '@nestjs/common';

// Chỉ các trạng thái "chờ khách duyệt" mới cho khách ACCEPT/REJECT (khớp canRespond ở FE).
export const PORTAL_DESIGN_RESPONDABLE_STATUSES = ['DEMO_SENT', 'CUSTOMER_REVIEWING'] as const;

export const PORTAL_DESIGN_NOT_PENDING_MESSAGE = 'Bản thiết kế này không còn chờ bạn duyệt. Vui lòng tải lại trang.';

export function portalDesignStatus(action: 'ACCEPT' | 'REJECT') {
    return action === 'ACCEPT' ? 'CUSTOMER_APPROVED' : 'DESIGNING';
}

export function canPortalRespondToDesign(status: string | null | undefined): boolean {
    return (PORTAL_DESIGN_RESPONDABLE_STATUSES as readonly string[]).includes(status as string);
}

export function assertPortalDesignRespondable(status: string | null | undefined) {
    if (!canPortalRespondToDesign(status)) throw new ConflictException(PORTAL_DESIGN_NOT_PENDING_MESSAGE);
}
