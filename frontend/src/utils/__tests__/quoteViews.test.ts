import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isQuoteRow, quoteViews } from '../quoteViews.ts';
import { readHiddenColumns, serializeHiddenColumns } from '../columnVisibility.ts';

test('open quotations count regardless of the original order code', () => {
    for (const order_code of ['SO-2601-0001', 'SO_Web_0001', 'BG-01', undefined]) {
        assert.equal(isQuoteRow({ status: 'QUOTATION', order_code }), true);
    }
});

test('CRM excludes direct orders, including cancelled SO and web orders', () => {
    for (const status of ['CANCELLED', 'SO_PENDING', 'SO_CONFIRMED', 'COMPLETED']) {
        for (const order_code of ['SO-2601-0001', 'SO_Web_0001']) {
            assert.equal(isQuoteRow({ status, order_code }), false);
        }
    }
    assert.equal(isQuoteRow({ status: 'SO_CONFIRMED', order_code: 'BG-01' }), true);
    assert.equal(isQuoteRow({ status: 'UNKNOWN', order_code: 'BG-01' }), false);
});

test('converted quotes retain their code and membership follows current status and assignee', () => {
    const rows = [
        { status: 'QUOTATION', order_code: 'BG-01', assigned_to_id: 7 },
        { status: 'SO_PENDING', order_code: 'BG-02', assigned_to: { id: 7 } },
        { status: 'COMPLETED', order_code: 'BG-03', assigned_to_id: 8 },
        { status: 'CANCELLED', order_code: 'BG-04' },
    ];
    const views = quoteViews(rows.filter(row => isQuoteRow(row)), 7);
    assert.deepEqual(views.all, rows);
    assert.deepEqual(views.mine, rows.slice(0, 2));
    assert.deepEqual(views.won, rows.slice(1, 3));
    assert.deepEqual(views.cancelled, [rows[3]]);
    assert.deepEqual(quoteViews(rows, NaN).mine, []);
});

test('stored column selection cannot hide locked columns or add stale ones', () => {
    const columns = [{ key: 'code', title: 'Mã', locked: true }, { key: 'date', title: 'Ngày' },
        { key: 'actions', title: 'Thao tác', locked: true }];
    assert.deepEqual(readHiddenColumns(serializeHiddenColumns(columns, ['code', 'date', 'actions', 'old']), columns), ['date']);
    assert.deepEqual(readHiddenColumns(null, columns), []);
});
