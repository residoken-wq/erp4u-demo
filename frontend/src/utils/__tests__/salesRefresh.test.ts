import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryHistory, orderRefreshWarning } from '../salesRefresh.ts';

test('Chỉ cảnh báo khi lượt tải lại đơn vẫn còn hiệu lực', () => {
    assert.equal(orderRefreshWarning(false), null);
    assert.equal(orderRefreshWarning(true), 'Không tải lại được chi tiết đơn, dữ liệu đang hiện có thể chưa mới. Hãy mở lại đơn.');
});

test('Phân biệt lịch sử giao hàng rỗng với dữ liệu không tải được', () => {
    assert.deepEqual(deliveryHistory([]), []);
    assert.deepEqual(deliveryHistory([{ id: 1 }]), [{ id: 1 }]);
    assert.equal(deliveryHistory(null), null);
    assert.equal(deliveryHistory({}), null);
});
