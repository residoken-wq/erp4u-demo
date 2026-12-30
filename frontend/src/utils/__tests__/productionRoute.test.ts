import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duplicateProcessMessage, routingPayload } from '../productionRoute.ts';

test('Chặn công đoạn trùng kể cả khi khác xưởng hoặc kiểu dữ liệu ID', () => {
    assert.equal(duplicateProcessMessage([
        { process_id: 7, supplier_id: 1 }, { process_id: '7', supplier_id: 2, step_name: 'May' },
    ]), 'Công đoạn "May" bị lặp trong quy trình. Mỗi công đoạn chỉ xuất hiện một lần.');
    assert.match(duplicateProcessMessage([{ process_id: 7 }, { process_id: 7 }]), /"7"/);
});

test('Cho phép các bước chưa có ID và công đoạn khác ID trùng tên', () => {
    assert.equal(duplicateProcessMessage([
        {}, { process_id: null }, { process_id: 1, step_name: 'May' }, { process_id: 2, step_name: 'May' },
    ]), '');
});

test('Giữ thứ tự và đơn giá khi có quyền xem giá', () => {
    const steps = [{ step_name: 'Cắt', cost: 0 }, { step_name: 'May', cost: 20 }];
    assert.deepEqual(routingPayload(steps, true), steps);
});

test('Bỏ đơn giá ở mọi bước mà không sửa dữ liệu biểu mẫu', () => {
    const steps = [
        { step_name: 'Cắt', cost: 0, is_required: true },
        { step_name: 'May', cost: 20, supplier_id: 1 },
    ];
    assert.deepEqual(routingPayload(steps, false), [
        { step_name: 'Cắt', is_required: true },
        { step_name: 'May', supplier_id: 1 },
    ]);
    assert.deepEqual(steps.map(step => step.cost), [0, 20]);
});

test('Gửi danh sách rỗng khi chưa có công đoạn', () => {
    assert.deepEqual(routingPayload(undefined, false), []);
});
