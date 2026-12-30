import { formatVnDate, toVnDateString } from './dateUtils.ts';

const EXCEL_FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function sanitizeExcelText(value: unknown): string {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return EXCEL_FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

export function getPrintStatusLabel(status: unknown): string {
    if (status === 'PRINT_DONE') return 'Đã in xong';
    if (status === 'PRINTING') return 'Đang in';
    return 'Chờ in';
}

export function matchesPrintStatus(orderStatus: unknown, statusFilter: string): boolean {
    if (!statusFilter || statusFilter === 'ALL') return true;
    if (statusFilter === 'PRINT_DONE') return orderStatus === 'PRINT_DONE';
    if (statusFilter === 'PRINTING') return orderStatus === 'PRINTING';
    return orderStatus !== 'PRINT_DONE' && orderStatus !== 'PRINTING';
}

function toFilterDateString(bound: unknown): string | null {
    if (!bound) return null;
    if (typeof bound === 'object' && typeof (bound as { format?: unknown }).format === 'function') {
        const maybeDayjs = bound as { isValid?: () => boolean; format: (fmt: string) => string };
        if (typeof maybeDayjs.isValid === 'function' && !maybeDayjs.isValid()) return null;
        return maybeDayjs.format('YYYY-MM-DD');
    }
    return toVnDateString(bound);
}

export function filterPrintOrders<T extends { print_deadline?: unknown; status?: unknown }>(
    orders: T[],
    deadlineRange: readonly [unknown, unknown] | null | undefined,
    statusFilter: string,
): T[] {
    const startVn = deadlineRange ? toFilterDateString(deadlineRange[0]) : null;
    const endVn = deadlineRange ? toFilterDateString(deadlineRange[1]) : null;
    const hasDateFilter = Boolean(startVn || endVn);

    return (orders || []).filter(order => {
        if (!matchesPrintStatus(order?.status, statusFilter)) {
            return false;
        }
        if (!hasDateFilter) {
            return true;
        }
        const deadlineVn = toVnDateString(order?.print_deadline);
        if (!deadlineVn) return false;
        if (startVn && deadlineVn < startVn) return false;
        if (endVn && deadlineVn > endVn) return false;
        return true;
    });
}

export interface PrintSheetOrderLike {
    school_name?: string | null;
    product_type?: string | null;
    product_style?: string | null;
    final_design_file?: string | null;
    background_color?: string | null;
    print_text_color?: string | null;
    dimensions?: string | null;
    print_type?: string | null;
    quantity?: number | string | null;
    notes?: string | null;
    status?: string | null;
    print_deadline?: unknown;
}

export const PRINT_SHEET_COLUMNS = [
    { header: 'Tên đơn vị', width: 28 },
    { header: 'Sản phẩm', width: 28 },
    { header: 'File chốt thiết kế', width: 38 },
    { header: 'Màu nền', width: 16 },
    { header: 'Màu chữ', width: 16 },
    { header: 'Kích thước', width: 16 },
    { header: 'Loại in', width: 16 },
    { header: 'SL', width: 10 },
    { header: 'Ghi chú kỹ thuật', width: 32 },
    { header: 'Trạng thái in', width: 16 },
    { header: 'Hạn in', width: 14 },
] as const;

export function buildPrintSheetRow(order: PrintSheetOrderLike): [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    number,
    string,
    string,
    string,
] {
    const productName = `${order?.product_type || ''}${order?.product_style ? ` (${order.product_style})` : ''}`.trim();
    const quantity = Number(order?.quantity) || 0;
    const deadline = formatVnDate(order?.print_deadline, '');

    return [
        sanitizeExcelText(order?.school_name || ''),
        sanitizeExcelText(productName),
        sanitizeExcelText(order?.final_design_file || ''),
        sanitizeExcelText(order?.background_color || ''),
        sanitizeExcelText(order?.print_text_color || ''),
        sanitizeExcelText(order?.dimensions || ''),
        sanitizeExcelText(order?.print_type || 'In lưới'),
        quantity,
        sanitizeExcelText(order?.notes || ''),
        sanitizeExcelText(getPrintStatusLabel(order?.status)),
        sanitizeExcelText(deadline),
    ];
}

export function populatePrintSheetWorkbook(ExcelJS: any, orders: PrintSheetOrderLike[]) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ERP4U';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Bảng gửi xưởng');
    const headerRow = sheet.addRow(PRINT_SHEET_COLUMNS.map(col => col.header));
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF108EE9' },
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

    PRINT_SHEET_COLUMNS.forEach((col, index) => {
        sheet.getColumn(index + 1).width = col.width;
    });
    sheet.getColumn(8).numFmt = '#,##0';

    const borderStyle = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
    };

    headerRow.eachCell((cell: any) => {
        cell.border = borderStyle;
    });

    (orders || []).forEach(order => {
        const row = sheet.addRow(buildPrintSheetRow(order));
        row.eachCell((cell: any) => {
            cell.border = borderStyle;
            cell.alignment = { vertical: 'middle' };
        });
        row.getCell(8).numFmt = '#,##0';
        row.getCell(8).alignment = { vertical: 'middle', horizontal: 'right' };
        row.getCell(11).alignment = { vertical: 'middle', horizontal: 'center' };
    });

    return workbook;
}

export async function exportPrintSheetToExcel(orders: PrintSheetOrderLike[]): Promise<void> {
    const [{ default: ExcelJSMod }, fileSaverMod] = await Promise.all([
        import('exceljs'),
        import('file-saver'),
    ]);
    const ExcelJS: any = (ExcelJSMod as any)?.default || ExcelJSMod;
    const saveAs: any = fileSaverMod.saveAs || (fileSaverMod as any)?.default?.saveAs || (fileSaverMod as any)?.default;

    const workbook = populatePrintSheetWorkbook(ExcelJS, orders);
    const buffer = await workbook.xlsx.writeBuffer();
    const dateTag = toVnDateString(new Date()) || 'export';
    saveAs(
        new Blob([buffer], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        `bang-gui-xuong-in-${dateTag}.xlsx`,
    );
}
