import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCurrentRequest, isCurrentOrderRequest, matchesOrderRoute, refreshOrder } from '../requestGuard.ts';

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

test('Trang đơn khớp id hoặc mã theo URL, loại phản hồi sai đơn và rỗng', () => {
    const order = { ...a, order_code: 'DH-01' };
    assert.ok(matchesOrderRoute('1', order));
    assert.ok(matchesOrderRoute('DH-01', order));
    assert.equal(matchesOrderRoute('2', order), false);
    assert.equal(matchesOrderRoute('DH-02', order), false);
    assert.equal(matchesOrderRoute('1', null), false);
});

test('Đóng rồi mở lại A loại cả GET cũ dù id và lượt làm mới vẫn khớp', () => {
    assert.equal(isCurrentOrderRequest(1, 3, 1, 1), false);
    assert.equal(isCurrentOrderRequest(3, 3, 1, 2), false);
    assert.ok(isCurrentOrderRequest(3, 3, 2, 2));
});

test('Lỗi tải B giữ bảng rỗng khi dữ liệu hoặc lỗi của A đến muộn', () => {
    let latest = 0;
    let rows = [a];
    let failed = false;
    const start = () => {
        const turn = ++latest;
        rows = [];
        return (result: typeof rows | null) => {
            if (!isCurrentRequest(turn, latest)) return;
            rows = result ?? [];
            failed = result === null;
        };
    };
    const finishA = start();
    const finishB = start();
    finishB(null);
    finishA([a]);
    assert.deepEqual(rows, []);
    assert.ok(failed);
    start()([b]);
    finishA(null);
    assert.deepEqual(rows, [b]);
    assert.equal(failed, false);
});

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
