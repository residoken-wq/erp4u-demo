import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatVnDate, toVnDateString } from '../dateUtils.ts';
import { orderDateForSave } from '../orderDate.ts';

test('Ngày đơn lúc 17:30 UTC là ngày hôm sau tại Việt Nam', () => {
    const timestamp = '2026-01-04T17:30:00Z';
    assert.equal(toVnDateString(timestamp), '2026-01-05');
    assert.equal(formatVnDate(timestamp), '05/01/2026');
    assert.equal(toVnDateString('2026-01-05'), '2026-01-05');
    for (const value of [null, '', 'invalid', '2026-02-30']) {
        assert.equal(toVnDateString(value), null);
    }
});

test('PUT chỉ gửi ngày khi khác ngày Việt Nam lúc mở đơn', () => {
    const opened = toVnDateString('2026-01-04T17:30:00Z');
    assert.deepEqual(orderDateForSave(true, opened, '2026-01-05'), {});
    assert.deepEqual(orderDateForSave(true, opened, '2026-01-04'), { order_date: '2026-01-04' });
});

test('Tạo mới vẫn gửi ngày đã chọn', () => {
    assert.deepEqual(orderDateForSave(false, '2026-01-05', '2026-01-05'), { order_date: '2026-01-05' });
    assert.deepEqual(orderDateForSave(false, null, null), { order_date: null });
});
