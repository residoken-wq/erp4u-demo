import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildImportErrorCsv,
    countImportErrorRows,
    csvCell,
    formatImportErrorLocation,
    importErrorCsvFileName,
    summarizeSalesImportPreview,
} from '../salesImportPreview.ts';

it('vị trí lỗi gộp row và rows, sắp xếp, bỏ trùng', () => {
    assert.equal(formatImportErrorLocation({ row: 4, error: 'x' }), 'Dòng 4');
    assert.equal(formatImportErrorLocation({ rows: [5, 2, 5], error: 'x' }), 'Dòng 2, 5');
    assert.equal(formatImportErrorLocation({ key: 'K', error: 'x' }), '');
});

it('đếm số dòng lỗi khác nhau; lỗi không gắn dòng tính 1', () => {
    assert.equal(countImportErrorRows([
        { row: 4, error: 'a' },
        { rows: [2, 4], error: 'b' },
        { key: 'K', error: 'c' },
    ]), 3);
    assert.equal(countImportErrorRows([]), 0);
});

it('tóm tắt xem trước: số đơn hợp lệ, cảnh báo trùng, tổng tạm tính, khoá nút khi 0 đơn', () => {
    const summary = summarizeSalesImportPreview({
        validOrderCount: 2,
        errorRowCount: 1,
        orders: [
            { key: 'a', rows: [2], customer_code: 'KH-TEST-01', customer_name: 'Khách Test 01', order_date: '2026-08-25', line_count: 1, total_quantity: 2, estimated_total: 100000 },
            { key: 'b', rows: [3], customer_code: 'KH-TEST-02', customer_name: 'Khách Test 02', order_date: '2026-08-25', line_count: 1, total_quantity: 1, estimated_total: 50000 },
        ],
        warnings: [
            { type: 'duplicate_row', rows: [2, 4] },
            { type: 'existing_order', rows: [3], order_codes: ['SO-TEST-1'] },
            { type: 'skipped_row', rows: [9] },
            { type: 'unknown_sku', rows: [7], message: 'Dòng 7: SKU TEST-NEW chưa có trong danh mục — sẽ tạo dòng không gắn sản phẩm' },
        ],
    });
    assert.deepEqual(summary, {
        validOrderCount: 2,
        errorRowCount: 1,
        duplicateWarningCount: 1,
        existingOrderWarningCount: 1,
        unknownSkuWarningCount: 1,
        otherWarningCount: 1,
        estimatedTotal: 150000,
        canImport: true,
    });
    const empty = summarizeSalesImportPreview({ orders: [], errors: [{ row: 2, error: 'x' }] });
    assert.equal(empty.canImport, false);
    assert.equal(empty.validOrderCount, 0);
    assert.equal(empty.errorRowCount, 1);
    assert.equal(summarizeSalesImportPreview(null).canImport, false);
});

it('CSV lỗi có BOM UTF-8, CRLF, thoát ngoặc kép và chặn công thức', () => {
    const csv = buildImportErrorCsv([
        { row: 4, error: 'Dòng 4: Không tìm thấy sản phẩm mã "TEST-9"' },
        { rows: [2, 3], error: '=HYPERLINK("x")' },
        { key: 'K', error: 'Lỗi chung' },
    ]);
    assert.ok(csv.startsWith('\uFEFF'));
    const lines = csv.slice(1).split('\r\n');
    assert.equal(lines[0], '"Dòng Excel","Lý do"');
    assert.equal(lines[1], '"4","Dòng 4: Không tìm thấy sản phẩm mã ""TEST-9"""');
    assert.equal(lines[2], '"2, 3","\'=HYPERLINK(""x"")"');
    assert.equal(lines[3], '"","Lỗi chung"');
    assert.equal(lines[4], '');
    assert.equal(csvCell('-5'), '"\'-5"');
    assert.equal(csvCell(null), '""');
});

it('tên file CSV theo ngày giờ', () => {
    assert.equal(importErrorCsvFileName(new Date(2026, 11, 26, 9, 5)), 'loi-nhap-don-hang-20261226-0905.csv');
});
