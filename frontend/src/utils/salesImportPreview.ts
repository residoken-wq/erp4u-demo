/**
 * P16 — Nhập Excel đơn hàng có bước xem trước.
 * Hàm thuần: tóm tắt kết quả xem trước (dryRun) và dựng CSV danh sách lỗi phía client.
 */

export interface ImportErrorItem {
    /** Số dòng Excel (lỗi theo dòng). */
    row?: number;
    /** Các dòng Excel thuộc đơn bị lỗi (lỗi theo đơn). */
    rows?: number[];
    key?: string;
    error: string;
}

export interface ImportWarningItem {
    type?: 'duplicate_row' | 'existing_order' | 'skipped_row' | 'unknown_sku' | string;
    rows?: number[];
    message?: string;
    order_codes?: string[];
}

export interface SalesImportPreviewOrder {
    key: string;
    rows: number[];
    customer_code: string;
    customer_name: string | null;
    order_date: string;
    line_count: number;
    total_quantity: number;
    estimated_total: number;
    existing_order_codes?: string[];
}

export interface SalesImportPreview {
    dryRun?: boolean;
    totalRows?: number;
    validOrderCount?: number;
    errorRowCount?: number;
    orders?: SalesImportPreviewOrder[];
    errors?: ImportErrorItem[];
    warnings?: ImportWarningItem[];
}

export interface SalesImportPreviewSummary {
    validOrderCount: number;
    errorRowCount: number;
    duplicateWarningCount: number;
    existingOrderWarningCount: number;
    /** SKU chưa có trong danh mục — vẫn nhập, tạo dòng không gắn sản phẩm. */
    unknownSkuWarningCount: number;
    otherWarningCount: number;
    estimatedTotal: number;
    canImport: boolean;
}

/** Các dòng Excel của một lỗi, theo thứ tự tăng dần, không trùng. */
export function importErrorRows(item: ImportErrorItem): number[] {
    const rows = new Set<number>();
    if (typeof item.row === 'number' && Number.isFinite(item.row)) rows.add(item.row);
    for (const r of item.rows || []) {
        if (typeof r === 'number' && Number.isFinite(r)) rows.add(r);
    }
    return Array.from(rows).sort((a, b) => a - b);
}

/** Nhãn vị trí lỗi: "Dòng 4" / "Dòng 2, 3" / "" khi không xác định được dòng. */
export function formatImportErrorLocation(item: ImportErrorItem): string {
    const rows = importErrorRows(item);
    return rows.length > 0 ? `Dòng ${rows.join(', ')}` : '';
}

/** Số dòng Excel khác nhau bị lỗi; lỗi không gắn dòng tính là 1. */
export function countImportErrorRows(errors: ImportErrorItem[] = []): number {
    const rows = new Set<number>();
    let unlocated = 0;
    for (const item of errors) {
        const itemRows = importErrorRows(item);
        if (itemRows.length === 0) unlocated++;
        else itemRows.forEach((r) => rows.add(r));
    }
    return rows.size + unlocated;
}

export function summarizeSalesImportPreview(preview: SalesImportPreview | null | undefined): SalesImportPreviewSummary {
    const orders = preview?.orders || [];
    const warnings = preview?.warnings || [];
    const validOrderCount = typeof preview?.validOrderCount === 'number' ? preview.validOrderCount : orders.length;
    const errorRowCount = typeof preview?.errorRowCount === 'number'
        ? preview.errorRowCount
        : countImportErrorRows(preview?.errors || []);
    const duplicateWarningCount = warnings.filter((w) => w.type === 'duplicate_row').length;
    const existingOrderWarningCount = warnings.filter((w) => w.type === 'existing_order').length;
    const unknownSkuWarningCount = warnings.filter((w) => w.type === 'unknown_sku').length;
    const estimatedTotal = orders.reduce((sum, o) => sum + (Number(o.estimated_total) || 0), 0);
    return {
        validOrderCount,
        errorRowCount,
        duplicateWarningCount,
        existingOrderWarningCount,
        unknownSkuWarningCount,
        otherWarningCount: warnings.length - duplicateWarningCount - existingOrderWarningCount - unknownSkuWarningCount,
        estimatedTotal,
        canImport: validOrderCount > 0,
    };
}

/** Ô CSV an toàn: bọc ngoặc kép, nhân đôi ngoặc kép, chặn công thức khi mở bằng Excel. */
export function csvCell(value: unknown): string {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
}

export const CSV_BOM = '\uFEFF';

/** CSV danh sách lỗi (UTF-8 có BOM để Excel đọc đúng tiếng Việt), dòng phân cách CRLF. */
export function buildImportErrorCsv(errors: ImportErrorItem[] = []): string {
    const lines = [[csvCell('Dòng Excel'), csvCell('Lý do')].join(',')];
    for (const item of errors) {
        lines.push([csvCell(importErrorRows(item).join(', ')), csvCell(item.error)].join(','));
    }
    return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}

/** Tên file CSV lỗi theo ngày giờ máy người dùng, ví dụ `loi-nhap-don-hang-20261226-0930.csv`. */
export function importErrorCsvFileName(now: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    return `loi-nhap-don-hang-${stamp}.csv`;
}
