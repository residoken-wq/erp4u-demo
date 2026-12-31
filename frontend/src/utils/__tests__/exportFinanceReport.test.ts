import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFinanceWorkbook } from '../exportFinanceReport.ts';

test('exports loaded totals and Vietnamese calendar dates with literal text cells', async () => {
    const row = {
        type: 'INCOME', status: 'COMPLETED', amount: '120000',
        accounting_invoice_code: '00123', reference_code: '00123',
        description: '=1+1', accounting_note: '@demo', cost: 123,
    };
    const book = await buildFinanceWorkbook({
        period: '12/2026', summary: { income: 100, expense: 200, profit: -100 },
        transactions: [
            { ...row, date: '2026-12-01T16:59:59Z' },
            { ...row, date: '2026-12-01T17:00:00Z', type: 'EXPENSE', description: '+1', accounting_note: '-2' },
        ],
    });
    const buffer = await book.xlsx.writeBuffer();
    await book.xlsx.load(buffer);
    const [totals, sheet] = book.worksheets;
    assert.deepEqual(book.worksheets.map(s => s.name), ['Tổng hợp', 'Giao dịch']);
    assert.deepEqual(['B1', 'B2', 'B3', 'B4'].map(c => totals.getCell(c).value), ['12/2026', 100, 200, -100]);
    assert.equal(totals.getCell('B4').numFmt, '#,##0');
    assert.equal(sheet.columnCount, 8);
    assert.equal(sheet.rowCount, 3);
    assert.deepEqual(sheet.getCell('A2').value, new Date('2026-12-01T00:00:00Z'));
    assert.deepEqual(sheet.getCell('A3').value, new Date('2026-12-02T00:00:00Z'));
    assert.equal(sheet.getCell('F2').numFmt, '#,##0');
    assert.deepEqual(['B2','C2','D2','E2','F2','G2','H2','D3','E3','H3'].map(c => sheet.getCell(c).value),
        ['Thu', '00123', '=1+1', '@demo', 120000, '00123', 'Đã thu', '+1', '-2', 'Đã chi']);
});

test('leaves hidden amounts blank and omits hidden profit', async () => {
    const book = await buildFinanceWorkbook({
        period: '2026', summary: { income: 10, expense: null, profit: null },
        transactions: [{ date: '2026-01-01', type: 'EXPENSE', amount: null, status: 'COMPLETED' }],
    });
    assert.equal(book.worksheets[0].rowCount, 3);
    assert.equal(book.worksheets[0].getCell('B3').value, null);
    assert.equal(book.worksheets[1].getCell('F2').value, null);
});

test('phiếu thu nhiều đơn ghi đủ mã đơn lấy từ phân bổ', async () => {
    const book = await buildFinanceWorkbook({
        period: '12/2026', summary: { income: 300, expense: 0 },
        transactions: [{ date: '2026-12-01', type: 'INCOME', amount: 300, status: 'COMPLETED', reference_code: null,
            allocations: [{ refCode: 'SO-01' }, { refCode: 'SO-02' }] }],
    });
    assert.equal(book.worksheets[1].getCell('G2').value, 'SO-01, SO-02');
});
