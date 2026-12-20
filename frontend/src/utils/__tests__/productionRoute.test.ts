import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routingPayload } from '../productionRoute.ts';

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
