import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import {
    BOD_ALL_TIME_LABEL,
    BOD_ALL_TIME_TOOLTIP,
    bodYearPeriodLabel,
    bodYearPeriodTooltip,
    changeBodYear,
    classifyFollowUp,
    createInitialBodPeriod,
    goodsIssueStatus,
    ownerName,
    purchaseOrderStatus,
    selectBodAllTime,
    selectBodMonth,
    selectBodYearScope,
    setBodCustomRange,
} from '../bodFollowUpViews.ts';
import { salesOrderStatus } from '../salesOrderStatus.ts';

function classify(due_date?: string, next_action = 'Gọi lại', blocker = '', status = 'DEPOSITED') {
    return classifyFollowUp({ status, bod_follow_up: { due_date, next_action, blocker } }, '2026-12-30');
}

test('quá hạn tính đến hôm qua, thiếu hoặc sai ngày không quá hạn', () => {
    assert.equal(classify('2026-12-29').overdue, true);
    assert.equal(classify('2026-12-29').attention, true);
    for (const date of [undefined, '', '2026-02-30', 'invalid']) {
        assert.equal(classify(date).overdue, false);
        assert.equal(classify(date).soon, false);
    }
});

test('sắp đến hạn từ hôm nay đến ba ngày tới, kể cả qua năm', () => {
    assert.equal(classify('2026-12-30').soon, true);
    assert.equal(classify('2027-01-02').soon, true);
    assert.equal(classify('2027-01-03').soon, false);
    assert.equal(classify('2026-12-30').attention, false);
});

test('thiếu hành động hoặc có vướng mắc đều cần chú ý', () => {
    assert.equal(classifyFollowUp({}, '2026-12-30').missing, true);
    assert.equal(classify(undefined, '  ').attention, true);
    assert.equal(classify(undefined, 'Gọi lại', 'Chờ mẫu').attention, true);
    assert.equal(classify(undefined, 'Gọi lại', '  ').attention, false);
});

test('đơn hoàn thành chỉ thuộc Đã xong và Tất cả', () => {
    assert.deepEqual(classify('2026-12-29', '', 'Chờ mẫu', 'COMPLETED'), {
        all: true, done: true, missing: false, attention: false, overdue: false, soon: false,
    });
    assert.equal(classify(undefined, '', '', 'MANUFACTURING_COMPLETED').done, false);
});

test('tên người phụ trách ưu tiên full_name rồi username, thiếu thì Chưa phân công', () => {
    assert.equal(ownerName({ assigned_to_id: 2, assigned_to: { id: 2, full_name: 'Nhân viên Demo 02', username: 'nv02' } }), 'Nhân viên Demo 02');
    assert.equal(ownerName({ assigned_to_id: 2, assigned_to: { id: 2, full_name: '  ', username: 'nv02' } }), 'nv02');
    assert.equal(ownerName({ assigned_to_id: null, customer: { assigned_to: { id: 5, full_name: 'Phụ trách KH' } } }), 'Phụ trách KH');
    assert.equal(ownerName({ assigned_to_id: null, customer: { assigned_to: { id: 5, full_name: '', username: 'kh05' } } }), 'kh05');
    assert.equal(ownerName({ assigned_to_id: 2, assigned_to: null, customer: { assigned_to: { id: 5, full_name: 'Phụ trách KH' } } }), 'Chưa phân công');
    assert.equal(ownerName({ assigned_to_id: null, assigned_to: null, customer: null }), 'Chưa phân công');
});

test('nhãn trạng thái đơn hàng, PO và PXK đều có tiếng Việt', () => {
    assert.equal(salesOrderStatus('PLANNED').label, 'Kế Hoạch SX');
    assert.equal(salesOrderStatus('LEAD').label, 'Khách tiềm năng');
    assert.equal(salesOrderStatus('UNKNOWN_STATUS').label, 'Chưa xác định');
    assert.equal(purchaseOrderStatus('DRAFT').label, 'Nháp');
    assert.equal(purchaseOrderStatus('PARTIAL_DELIVERED').label, 'Giao 1 phần');
    assert.equal(purchaseOrderStatus('UNKNOWN').label, 'Chưa xác định');
    assert.equal(goodsIssueStatus('CONFIRMED').label, 'Đã duyệt (Chờ giao)');
    assert.equal(goodsIssueStatus(null).label, 'Chưa xác định');
});

test('bộ lọc kỳ BOD Follow Up phân biệt rõ Năm và Mọi thời gian', () => {
    assert.equal(bodYearPeriodLabel(2026), 'Năm 2026');
    assert.equal(BOD_ALL_TIME_LABEL, 'Mọi thời gian');
    assert.match(bodYearPeriodTooltip(2026), /2026/);
    assert.ok(BOD_ALL_TIME_TOOLTIP.length > 0);

    const init = createInitialBodPeriod(2026);
    assert.equal(init.mode, 'all');
    assert.equal(init.year, 2026);
    assert.deepEqual(init.range, [null, null]);

    const yearScoped = selectBodYearScope(init);
    assert.equal(yearScoped.mode, 'year');
    assert.equal(yearScoped.range[0]?.format('YYYY-MM-DD'), '2026-01-01');
    assert.equal(yearScoped.range[1]?.format('YYYY-MM-DD'), '2026-12-31');

    const febLeap = selectBodMonth(changeBodYear(yearScoped, 2024), 2);
    assert.equal(febLeap.mode, 'month');
    assert.equal(febLeap.month, 2);
    assert.equal(febLeap.range[0]?.format('YYYY-MM-DD'), '2024-02-01');
    assert.equal(febLeap.range[1]?.format('YYYY-MM-DD'), '2024-02-29');

    const feb2025 = changeBodYear(febLeap, 2025);
    assert.equal(feb2025.mode, 'month');
    assert.equal(feb2025.range[0]?.format('YYYY-MM-DD'), '2025-02-01');
    assert.equal(feb2025.range[1]?.format('YYYY-MM-DD'), '2025-02-28');

    const custom = setBodCustomRange(feb2025, [dayjs('2025-03-01'), dayjs('2025-03-15')]);
    assert.equal(custom.mode, 'custom');
    assert.equal(custom.range[0]?.format('YYYY-MM-DD'), '2025-03-01');

    const cleared = setBodCustomRange(custom, null);
    assert.equal(cleared.mode, 'all');
    assert.deepEqual(cleared.range, [null, null]);

    const backAll = selectBodAllTime(yearScoped);
    assert.equal(backAll.mode, 'all');
    assert.deepEqual(backAll.range, [null, null]);
});
