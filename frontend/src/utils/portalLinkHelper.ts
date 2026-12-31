import { formatVnDate } from './dateUtils.ts';

export const DEFAULT_QC_LIMIT = 5;

export interface PortalExpiryInfo {
    text: string | null;
    expired: boolean;
    tooltip?: string;
}

export interface PortalQcSource {
    qc_remaining?: Record<string | number, number> | null;
    outsourcing_delivery_info?: {
        qc_submissions?: Record<string | number, number> | null;
        qc_extra?: Record<string | number, number> | null;
        [key: string]: unknown;
    } | null;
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
 * Cập nhật trạng thái PO cục bộ sau khi mở thêm lượt QC thành công.
 */
export function applyQcExtraToPo<T extends PortalQcSource>(
    po: T | null | undefined,
    itemId: number,
    newRemaining: number,
    addedCount: number,
): (T & { qc_remaining: Record<string | number, number> }) | null | undefined {
    if (!po) return po;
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
