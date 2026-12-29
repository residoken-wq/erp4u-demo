import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectFinanceTab } from '../financeTab.ts';

test('Mở đúng tab được phép xem từ liên kết cảnh báo', () => {
    assert.equal(selectFinanceTab('CASHFLOW', ['INCOME', 'CASHFLOW']), 'CASHFLOW');
});

test('Tab trống, lạ hoặc bị ẩn đều trở về tab đầu tiên có quyền xem', () => {
    for (const tab of [null, '', '1', 'receivables', 'PAYROLL']) {
        assert.equal(selectFinanceTab(tab, ['EXPENSE', 'REPORT']), 'EXPENSE');
    }
    assert.equal(selectFinanceTab('REPORT', []), undefined);
});
