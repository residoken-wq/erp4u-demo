import type { Workbook } from 'exceljs';
import { toVnDateString } from './dateUtils.ts';

type Amount = number | string | null;
interface FinanceReport {
    period: string;
    summary: { income: Amount; expense: Amount; profit?: Amount };
    transactions: {
        date: string;
        type: string;
        accounting_invoice_code?: string;
        description?: string;
        accounting_note?: string;
        amount: Amount;
        reference_code?: string | null;
        allocations?: { refCode?: string }[] | null;
        status: string;
    }[];
}

const money = (value: Amount) => value == null ? null : Number(value);

export async function buildFinanceWorkbook(report: FinanceReport): Promise<Workbook> {
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    const totals = book.addWorksheet('Tổng hợp');
    totals.columns = [{ width: 20 }, { width: 24 }];
    const { income, expense, profit } = report.summary;
    totals.addRow(['Kỳ', report.period]);
    totals.addRow(['Tổng thu', money(income)]);
    totals.addRow(['Tổng chi', money(expense)]);
    if (profit != null) totals.addRow(['Chênh lệch', money(profit)]);
    totals.getColumn(1).font = { bold: true };
    totals.getColumn(2).numFmt = '#,##0';

    const sheet = book.addWorksheet('Giao dịch', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [16, 10, 22, 44, 36, 20, 24, 18].map(width => ({ width }));
    sheet.addRow(['Ngày', 'Loại', 'Số Hóa Đơn', 'Diễn giải', 'Ghi chú', 'Số tiền', 'Mã tham chiếu', 'Trạng thái']).font = { bold: true };
    sheet.getColumn(1).numFmt = 'dd/mm/yyyy';
    sheet.getColumn(6).numFmt = '#,##0';
    for (const row of report.transactions) {
        const date = toVnDateString(row.date);
        const incoming = row.type === 'INCOME';
        const status = row.status === 'DRAFT' ? 'Nháp' : row.status === 'CANCELLED' ? 'Đã hủy'
            : row.status === 'COMPLETED' ? (incoming ? 'Đã thu' : 'Đã chi') : '';
        // Phiếu thu nhiều đơn không có mã chung, mã từng đơn nằm trong phân bổ.
        const refs = row.reference_code || (row.allocations ?? []).map(a => a?.refCode).filter(Boolean).join(', ');
        // ExcelJS stores plain strings as text, including leading formula characters.
        sheet.addRow([
            date ? new Date(date + 'T00:00:00Z') : null, incoming ? 'Thu' : 'Chi',
            String(row.accounting_invoice_code ?? ''), String(row.description ?? ''),
            String(row.accounting_note ?? ''), money(row.amount), refs, status,
        ]);
    }
    return book;
}

export async function exportFinanceReport(report: FinanceReport) {
    const book = await buildFinanceWorkbook(report);
    const fileSaver = await import('file-saver');
    const saveAs = fileSaver.saveAs || fileSaver.default.saveAs || fileSaver.default;
    const blob = new Blob([await book.xlsx.writeBuffer()], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    saveAs(blob, 'Bao-cao-' + report.period.replace('/', '-') + '.xlsx');
}
