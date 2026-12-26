import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFollowUp, goodsIssueStatus, ownerName, purchaseOrderStatus } from '../bodFollowUpViews.ts';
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
