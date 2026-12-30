import { sanitizeExcelText } from '../../utils/printSheetHelpers.ts';

export const RECEIVABLES_EXCEL_HEADERS = [
    'Khách hàng',
    'Mã đơn',
    'Giá trị sau trả hàng',
    'Còn nợ',
];

export type ReceivableExcelRow = [string, string, number, number];

export function buildReceivablesWorkbook(
    ExcelJS: any,
    debtRows: ReadonlyArray<ReadonlyArray<unknown>>,
) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Công nợ phải thu');
    sheet.addRow(RECEIVABLES_EXCEL_HEADERS).font = { bold: true };

    let totalAmountCents = 0;
    let totalRemainingCents = 0;

    for (const rowValues of debtRows) {
        const amount = Number(rowValues[2]) || 0;
        const remaining = Number(rowValues[3]) || 0;
        totalAmountCents += Math.round(amount * 100);
        totalRemainingCents += Math.round(remaining * 100);

        const row = sheet.addRow([
            sanitizeExcelText(rowValues[0] ?? ''),
            sanitizeExcelText(rowValues[1] ?? ''),
            amount,
            remaining,
        ]);
        row.getCell(3).numFmt = '#,##0';
        row.getCell(4).numFmt = '#,##0';
    }

    const totalAmount = totalAmountCents / 100;
    // Cộng từ chính các dòng trong file, để người nhận file tự kiểm được.
    const totalRemaining = totalRemainingCents / 100;

    const totalRow = sheet.addRow(['Tổng cộng', '', totalAmount, totalRemaining]);
    totalRow.font = { bold: true };
    totalRow.getCell(3).numFmt = '#,##0';
    totalRow.getCell(4).numFmt = '#,##0';

    [36, 22, 24, 18].forEach((width, index) => {
        sheet.getColumn(index + 1).width = width;
    });
    sheet.getColumn(3).numFmt = '#,##0';
    sheet.getColumn(4).numFmt = '#,##0';

    return workbook;
}
