import { formatVnDate } from './dateUtils.ts';

export const DEFAULT_QC_LIMIT = 5;

export interface PortalExpiryInfo {
    text: string | null;
    expired: boolean;
    tooltip?: string;
}

export interface PortalQcSource {
    id?: number | string | null;
    qc_remaining?: Record<string | number, number> | null;
    outsourcing_delivery_info?: {
        qc_submissions?: Record<string | number, number> | null;
        qc_extra?: Record<string | number, number> | null;
        [key: string]: unknown;
    } | null;
}

export interface PortalLinkTarget {
    id?: number | string | null;
    uuid?: string | null;
    portal_expires_at?: string | null;
}

export interface PortalDashboardPo extends PortalQcSource {
    id?: number;
    uuid?: string;
    status?: string;
    [key: string]: unknown;
}

export interface PortalDashboardData<TPo extends PortalDashboardPo = PortalDashboardPo> {
    supplier?: unknown;
    pos?: TPo[];
    qcLogs?: unknown[];
    [key: string]: unknown;
}

/**
 * Kiểm tra xem thời điểm hết hạn (ISO string hoặc Date) đã qua hay chưa.
 * Trả về false nếu null/undefined hoặc không hợp lệ.
 */
export function isPortalLinkExpired(
    expiresAt: string | Date | null | undefined,
    nowMs: number = Date.now(),
): boolean {
    if (expiresAt === null || expiresAt === undefined || expiresAt === '') return false;
    const ms = new Date(expiresAt).getTime();
    if (!Number.isFinite(ms)) return false;
    return nowMs >= ms;
}

/**
 * Tạo nhãn hiển thị hạn dùng link cổng NCC / PO theo giờ Việt Nam.
 */
export function formatPortalExpiryInfo(options: {
    hasUuid: boolean;
    expiresAt?: string | Date | null;
    activeUntilCompleted?: boolean;
    nowMs?: number;
}): PortalExpiryInfo {
    const { hasUuid, expiresAt, activeUntilCompleted = false, nowMs = Date.now() } = options;
    if (!hasUuid) return { text: null, expired: false };

    if (expiresAt === null || expiresAt === undefined || expiresAt === '') {
        if (activeUntilCompleted) {
            return { text: 'Dùng được đến khi đơn hoàn tất', expired: false };
        }
        return { text: null, expired: false };
    }

    const ms = new Date(expiresAt).getTime();
    if (!Number.isFinite(ms)) return { text: null, expired: false };

    const formatted = formatVnDate(expiresAt, '');
    if (!formatted) return { text: null, expired: false };

    if (nowMs >= ms) {
        return {
            text: 'Đã hết hạn',
            expired: true,
            tooltip: `Hết hạn ngày ${formatted}`,
        };
    }

    return {
        text: `Hạn đến ${formatted}`,
        expired: false,
    };
}

/**
 * Tính số lượt QC còn lại cho một mặt hàng dựa trên qc_remaining hoặc outsourcing_delivery_info.
 * Trả về null nếu dữ liệu chi tiết chưa có hoặc itemId không hợp lệ.
 */
export function getItemQcRemaining(
    source: PortalQcSource | null | undefined,
    itemId: number | string | null | undefined,
): number | null {
    const numericId = Number(itemId);
    if (itemId === null || itemId === undefined || !Number.isSafeInteger(numericId) || numericId <= 0) {
        return null;
    }
    if (!source || typeof source !== 'object') return null;

    if (source.qc_remaining && typeof source.qc_remaining === 'object') {
        const hasKey =
            Object.prototype.hasOwnProperty.call(source.qc_remaining, numericId) ||
            Object.prototype.hasOwnProperty.call(source.qc_remaining, String(numericId));
        if (hasKey) {
            const raw = Number(source.qc_remaining[numericId] ?? source.qc_remaining[String(numericId)]);
            return Number.isFinite(raw) ? Math.max(0, raw) : null;
        }
    }

    if (Object.prototype.hasOwnProperty.call(source, 'outsourcing_delivery_info')) {
        const info = source.outsourcing_delivery_info || {};
        const extraRaw = Number(info?.qc_extra?.[numericId] ?? info?.qc_extra?.[String(numericId)] ?? 0);
        const usedRaw = Number(info?.qc_submissions?.[numericId] ?? info?.qc_submissions?.[String(numericId)] ?? 0);
        const extra = Number.isFinite(extraRaw) ? extraRaw : 0;
        const used = Number.isFinite(usedRaw) ? usedRaw : 0;
        return Math.max(0, DEFAULT_QC_LIMIT + extra - used);
    }

    return null;
}

/**
 * Cập nhật thông tin link portal mới vào PO chỉ khi đúng ID PO đã gửi yêu cầu.
 */
export function applyPortalLinkToPo<T extends PortalLinkTarget>(
    po: T | null | undefined,
    expectedPoId: number,
    uuid: string,
    expiresAt: string | null,
): T | null | undefined {
    if (!po || Number(po.id) !== expectedPoId) return po;
    return {
        ...po,
        uuid,
        portal_expires_at: expiresAt,
    };
}

/**
 * Ghép portal_expires_at sau khi đổi trạng thái vào đúng PO đang mở mà giữ nguyên bản nháp.
 */
export function mergePoPortalExpiry<T extends { id?: number | string | null; portal_expires_at?: string | null }>(
    po: T | null | undefined,
    expectedPoId: number,
    portalExpiresAt: string | null | undefined,
): T | null | undefined {
    if (!po || Number(po.id) !== expectedPoId) return po;
    return {
        ...po,
        portal_expires_at: portalExpiresAt ?? null,
    };
}

/**
 * Hiển thị cột "Lượt QC" cho mọi đơn mà NCC gửi được QC từ PortalSupplierDashboard (trừ POOLED).
 */
export function shouldShowPoQcColumn(po: { type?: string | null } | null | undefined): boolean {
    return Boolean(po && po.type !== 'POOLED');
}

/**
 * Cập nhật đơn tương ứng trong dashboard NCC ngay từ phản hồi POST của supplierAction.
 * Phản hồi của supplierAction dùng DTO không có id/uuid nên đối chiếu theo poUuid gốc
 * và giữ lại id, uuid, thông tin item đã tải trên dashboard.
 */
export function applySupplierActionToPortalData<
    TData extends PortalDashboardData<TPo>,
    TPo extends PortalDashboardPo = PortalDashboardPo,
>(
    portalData: TData | null | undefined,
    poUuid: string | null | undefined,
    actionPoResponse: Partial<PortalDashboardPo> | null | undefined,
): TData | null | undefined {
    if (!portalData || !Array.isArray(portalData.pos) || !poUuid || !actionPoResponse || typeof actionPoResponse !== 'object') {
        return portalData;
    }
    let changed = false;
    const nextPos = portalData.pos.map((po) => {
        if (po?.uuid !== poUuid) return po;
        changed = true;
        const nextPo: TPo = {
            ...po,
            ...(typeof actionPoResponse.status === 'string' ? { status: actionPoResponse.status } : {}),
        };
        if (actionPoResponse.qc_remaining && typeof actionPoResponse.qc_remaining === 'object') {
            nextPo.qc_remaining = {
                ...(po.qc_remaining || {}),
                ...actionPoResponse.qc_remaining,
            };
        }
        if (actionPoResponse.outsourcing_delivery_info && typeof actionPoResponse.outsourcing_delivery_info === 'object') {
            nextPo.outsourcing_delivery_info = {
                ...(po.outsourcing_delivery_info || {}),
                ...actionPoResponse.outsourcing_delivery_info,
            };
        }
        return nextPo;
    });
    if (!changed) return portalData;
    return {
        ...portalData,
        pos: nextPos,
    };
}

/**
 * Cập nhật trạng thái PO cục bộ sau khi mở thêm lượt QC thành công.
 */
export function applyQcExtraToPo<T extends PortalQcSource>(
    po: T | null | undefined,
    itemId: number,
    newRemaining: number,
    addedCount: number,
    expectedPoId?: number,
): (T & PortalQcSource) | null | undefined {
    if (!po) return po;
    if (expectedPoId !== undefined && Number(po.id) !== expectedPoId) return po;
    const prevInfo = po.outsourcing_delivery_info || {};
    const prevExtra = Number(prevInfo.qc_extra?.[itemId] ?? 0);
    return {
        ...po,
        qc_remaining: {
            ...(po.qc_remaining || {}),
            [itemId]: Math.max(0, newRemaining),
        },
        outsourcing_delivery_info: {
            ...prevInfo,
            qc_extra: {
                ...(prevInfo.qc_extra || {}),
                [itemId]: (Number.isFinite(prevExtra) ? prevExtra : 0) + addedCount,
            },
        },
    };
}

/**
 * Trích xuất thông báo lỗi khi máy chủ trả về HTTP 410 (link hết hạn).
 */
export function extractPortalExpiredMessage(error: unknown): string | null {
    const err = error as { response?: { status?: number; data?: { message?: unknown } } } | null | undefined;
    if (err?.response?.status !== 410) return null;
    const serverMsg = err.response?.data?.message;
    if (typeof serverMsg === 'string' && serverMsg.trim()) {
        return serverMsg.trim();
    }
    return 'Đường dẫn đã hết hạn. Vui lòng liên hệ để nhận đường dẫn mới.';
}
