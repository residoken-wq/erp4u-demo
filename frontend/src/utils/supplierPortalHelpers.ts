import { PURCHASE_ORDER_STATUS } from './bodFollowUpViews.ts';

export interface PortalStatusMeta {
    color: string;
    label: string;
}

export const PORTAL_QC_STATUS: Record<string, PortalStatusMeta> = {
    PENDING: { color: 'default', label: 'Chờ kiểm' },
    IN_PROGRESS: { color: 'processing', label: 'Đang kiểm' },
    PASSED: { color: 'success', label: 'Đạt' },
    FAILED: { color: 'error', label: 'Không đạt' },
    CONDITIONAL: { color: 'warning', label: 'Đạt có điều kiện' },
};

export const PORTAL_INTERVIEW_STATUS: Record<string, PortalStatusMeta> = {
    PENDING: { color: 'blue', label: 'Chờ kết quả' },
    PASS: { color: 'green', label: 'Đạt' },
    FAIL: { color: 'red', label: 'Không đạt' },
    CANCELED: { color: 'default', label: 'Đã hủy' },
};

export const PORTAL_JOB_TYPE_LABELS: Record<string, string> = {
    FULL_TIME: 'Toàn thời gian',
    PART_TIME: 'Bán thời gian',
    INTERN: 'Thực tập',
    FREELANCE: 'Cộng tác viên',
};

export const PORTAL_PRINT_DESIGN_TYPES: Record<string, PortalStatusMeta> = {
    PRINT: { color: 'blue', label: 'In ấn' },
    EMBROIDERY: { color: 'purple', label: 'Thêu' },
};

function lookupPortalStatus(
    table: Record<string, PortalStatusMeta>,
    status?: string | null,
    defaultColor = 'default',
): PortalStatusMeta {
    if (typeof status !== 'string' || !status.trim()) {
        return { color: defaultColor, label: '-' };
    }
    if (Object.prototype.hasOwnProperty.call(table, status)) {
        return table[status];
    }
    return { color: defaultColor, label: status };
}

/** Trả về nhãn tiếng Việt và màu cho trạng thái PO trên cổng nhà cung cấp; giữ nguyên mã lạ. */
export function getSupplierPortalPoStatus(status?: string | null): PortalStatusMeta {
    return lookupPortalStatus(PURCHASE_ORDER_STATUS, status);
}

/** Trả về nhãn tiếng Việt và màu cho trạng thái phiếu QC trên cổng nhà cung cấp; giữ nguyên mã lạ. */
export function getSupplierPortalQcStatus(status?: string | null): PortalStatusMeta {
    return lookupPortalStatus(PORTAL_QC_STATUS, status);
}

/** Trả về nhãn tiếng Việt và màu cho kết quả phỏng vấn trên cổng tuyển dụng; giữ nguyên mã lạ. */
export function getRecruitmentInterviewStatus(status?: string | null): PortalStatusMeta {
    return lookupPortalStatus(PORTAL_INTERVIEW_STATUS, status, 'blue');
}

/** Trả về nhãn tiếng Việt cho hình thức làm việc trên cổng tuyển dụng; giữ nguyên mã lạ. */
export function getRecruitmentJobTypeLabel(jobType?: string | null): string {
    if (typeof jobType !== 'string' || !jobType.trim()) return '';
    if (Object.prototype.hasOwnProperty.call(PORTAL_JOB_TYPE_LABELS, jobType)) {
        return PORTAL_JOB_TYPE_LABELS[jobType];
    }
    return jobType;
}

/** Trả về nhãn tiếng Việt và màu cho loại thiết kế in/thêu trên cổng đơn mua hàng; giữ nguyên mã lạ. */
export function getPrintDesignTypeMeta(designType?: string | null): PortalStatusMeta {
    return lookupPortalStatus(PORTAL_PRINT_DESIGN_TYPES, designType, 'purple');
}

export interface PortalPurchaseColumnVisibility {
    showProcessStep: boolean;
    showProcessingDescription: boolean;
}

function hasNonEmptyText(value: unknown): boolean {
    if (value === null || value === undefined) return false;
    return String(value).trim().length > 0;
}

/**
 * Trên màn hình nhỏ (< 768px), ẩn các cột "Công đoạn" và "Mô tả sản xuất" khi mọi dòng đều trống.
 * Trên máy tính giữ nguyên tất cả cột.
 */
export function getPortalPurchaseColumnVisibility(
    items: readonly any[] | null | undefined,
    isMobile: boolean,
): PortalPurchaseColumnVisibility {
    if (!isMobile) {
        return { showProcessStep: true, showProcessingDescription: true };
    }
    const rows = Array.isArray(items) ? items : [];
    return {
        showProcessStep: rows.some((row) => hasNonEmptyText(row?.description)),
        showProcessingDescription: rows.some((row) => hasNonEmptyText(row?.product?.processing_description)),
    };
}

/** Tính tổng thành tiền kế hoạch và thực tế của các dòng hàng trên trang chi tiết PO. */
export function computePortalPurchaseTotals(items: readonly any[] | null | undefined): {
    total: number;
    actualTotal: number;
} {
    let total = 0;
    let actualTotal = 0;
    for (const item of Array.isArray(items) ? items : []) {
        total += Number(item?.subtotal || 0);
        actualTotal += Number(item?.actual_subtotal || 0);
    }
    return { total, actualTotal };
}

export function newSupplierRequest(action: 'UPDATE_PROGRESS' | 'SUBMIT_QC') {
    return { action, client_request_id: crypto.randomUUID() };
}

export function portalAmountRows(subtotal: number, amount: unknown) {
    const rows = [{ label: 'Cộng tiền hàng', value: subtotal }];
    const total = Number(amount ?? subtotal);
    if (Number.isFinite(total) && total !== subtotal) {
        rows.push({ label: 'Thuế/khác', value: total - subtotal }, { label: 'Tổng đơn', value: total });
    }
    return rows;
}

export function portalAmountHtml(data: any, columns: number) {
    const { total } = computePortalPurchaseTotals(data.items);
    return portalAmountRows(total, data.total_amount).map(({ label, value }) =>
        `<tr style="text-align:right;font-weight:bold"><td colspan="${columns - 1}">${label}</td><td>${value.toLocaleString()} ₫</td></tr>`
    ).join('');
}
