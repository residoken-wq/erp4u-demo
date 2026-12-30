import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import {
    PRINT_SHEET_COLUMNS,
    filterPrintOrders,
    getPrintStatusLabel,
    populatePrintSheetWorkbook,
    sanitizeExcelText,
} from '../printSheetHelpers.ts';

const srcRoot = fileURLToPath(new URL('../../', import.meta.url));

test('sanitizeExcelText neutralizes = + - @ tab cr prefixes', () => {
    assert.equal(sanitizeExcelText('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(sanitizeExcelText('+cmd|calc'), "'+cmd|calc");
    assert.equal(sanitizeExcelText('-100'), "'-100");
    assert.equal(sanitizeExcelText('@SUM(1,2)'), "'@SUM(1,2)");
    assert.equal(sanitizeExcelText('\tfoo'), "'\tfoo");
    assert.equal(sanitizeExcelText('\rbar'), "'\rbar");
    assert.equal(sanitizeExcelText('/api/files/design.pdf'), '/api/files/design.pdf');
    assert.equal(sanitizeExcelText(null), '');
});

test('filterPrintOrders filters by VN calendar date inclusive on both ends and real statuses', () => {
    const orders = [
        { id: 1, status: 'SENT_TO_PRINT', print_deadline: '2026-11-30T17:00:00.000Z' }, // 2026-12-01 VN
        { id: 2, status: 'PRINTING', print_deadline: '2026-12-05T16:59:59.000Z' },      // 2026-12-05 VN
        { id: 3, status: 'PRINT_DONE', print_deadline: '2026-12-05T17:00:00.000Z' },    // 2026-12-06 VN
        { id: 4, status: 'OTHER_CUSTOM', print_deadline: '2026-12-03' },
        { id: 5, status: 'SENT_TO_PRINT', print_deadline: null },
    ];

    const range = [
        { format: () => '2026-12-01' },
        { format: () => '2026-12-05' },
    ] as const;

    assert.deepEqual(
        filterPrintOrders(orders, range, 'ALL').map(o => o.id),
        [1, 2, 4],
    );
    assert.deepEqual(
        filterPrintOrders(orders, range, 'SENT_TO_PRINT').map(o => o.id),
        [1, 4],
    );
    assert.deepEqual(
        filterPrintOrders(orders, range, 'PRINTING').map(o => o.id),
        [2],
    );
    assert.deepEqual(
        filterPrintOrders(orders, null, 'PRINT_DONE').map(o => o.id),
        [3],
    );
});

test('populatePrintSheetWorkbook exports exact columns, numeric qty, dd/mm/yyyy VN date, VN status, plain text file path', () => {
    const workbook = populatePrintSheetWorkbook(ExcelJS, [
        {
            school_name: '= Trường Demo 01',
            product_type: 'Áo thun',
            product_style: 'Cổ tròn',
            final_design_file: '/api/files/designs/mau-01.pdf',
            background_color: 'Xanh navy',
            print_text_color: 'Trắng',
            dimensions: '20x30',
            print_type: null,
            quantity: '250.00',
            notes: '+Ưu tiên giao sớm',
            status: 'PRINTING',
            print_deadline: '2026-11-30T17:00:00.000Z',
        },
        {
            school_name: 'Trường Demo 02',
            product_type: 'Balo',
            final_design_file: '=HYPERLINK("http://x","click")',
            quantity: 100,
            status: 'PRINT_DONE',
            print_deadline: '2026-12-15',
        },
    ]);

    const sheet = workbook.getWorksheet('Bảng gửi xưởng');
    assert.ok(sheet);
    assert.equal(sheet.getRow(1).values.slice(1).join('|'), PRINT_SHEET_COLUMNS.map(c => c.header).join('|'));
    assert.equal(sheet.getRow(1).getCell(11).value, 'Hạn in');

    const row1 = sheet.getRow(2);
    assert.equal(row1.getCell(1).value, "'= Trường Demo 01");
    assert.equal(row1.getCell(2).value, 'Áo thun (Cổ tròn)');
    assert.equal(row1.getCell(3).value, '/api/files/designs/mau-01.pdf');
    assert.equal(typeof row1.getCell(3).value, 'string');
    assert.equal(row1.getCell(7).value, 'In lưới');
    assert.equal(row1.getCell(8).value, 250);
    assert.equal(typeof row1.getCell(8).value, 'number');
    assert.equal(row1.getCell(8).numFmt, '#,##0');
    assert.equal(row1.getCell(9).value, "'+Ưu tiên giao sớm");
    assert.equal(row1.getCell(10).value, 'Đang in');
    assert.equal(row1.getCell(11).value, '01/12/2026');

    const row2 = sheet.getRow(3);
    assert.equal(row2.getCell(3).value, "'=HYPERLINK(\"http://x\",\"click\")");
    assert.equal(row2.getCell(10).value, getPrintStatusLabel('PRINT_DONE'));
    assert.equal(row2.getCell(11).value, '15/12/2026');
});

test('PrintSheetManager.tsx connects filters, renames Deadline to Hạn in, disables export when empty, and removes mock notice', () => {
    const source = readFileSync(resolve(srcRoot, 'components/designs/PrintSheetManager.tsx'), 'utf8');
    assert.equal(source.includes('đang được xây dựng'), false);
    assert.equal(source.includes("title: 'Deadline'"), false);
    assert.match(source, /title:\s*'Hạn in'/);
    assert.match(source, /value="SENT_TO_PRINT"/);
    assert.match(source, /value="PRINTING"/);
    assert.match(source, /value="PRINT_DONE"/);
    assert.match(source, /disabled=\{filteredOrders\.length === 0 \|\| exporting\}/);
});
