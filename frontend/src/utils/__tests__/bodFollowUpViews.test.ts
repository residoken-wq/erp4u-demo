import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyFollowUp } from '../bodFollowUpViews.ts';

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
