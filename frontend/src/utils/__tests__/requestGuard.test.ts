import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCurrentRequest, refreshOrder } from '../requestGuard.ts';

test('Bảng chỉ nhận lượt mới dù lượt trước hoàn tất sau', () => {
    let turn = 0;
    const beforePut = ++turn;
    const afterPut = ++turn;
    assert.equal(isCurrentRequest(afterPut, turn), true);
    assert.equal(isCurrentRequest(beforePut, turn), false);
});

test('đóng rồi mở lại cùng khách cũng vô hiệu hóa lượt lưu cũ', () => {
    let turn = 1;
    const saving = turn;
    turn++;
    turn++;
    assert.equal(isCurrentRequest(saving, turn), false);
});

const a = { id: 1, version: 1 };
const b = { id: 2, version: 1 };
const updated = { id: 1, version: 2 };

test('làm mới A chỉ thay dữ liệu của A khi A còn mở', () => {
    assert.equal(refreshOrder(a, a.id, updated), updated);
    assert.equal(refreshOrder(b, a.id, updated), b);
    assert.equal(refreshOrder(null, a.id, updated), null);
});

test('bỏ qua phản hồi rỗng hoặc không khớp đơn yêu cầu', () => {
    assert.equal(refreshOrder(a, a.id, null), a);
    assert.equal(refreshOrder(a, a.id, b), a);
    assert.equal(refreshOrder(b, a.id, b), b);
});
