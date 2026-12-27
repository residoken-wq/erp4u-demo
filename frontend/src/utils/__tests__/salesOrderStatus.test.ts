import { it } from 'node:test';
import assert from 'node:assert/strict';
import { salesOrderStatus, salesOrderStatusOptions } from '../salesOrderStatus.ts';

it('labels every sales order status', () => {
    const labels = {
        LEAD: 'Khách tiềm năng', QUOTATION: 'Báo giá', SO_PENDING: 'Chờ xác nhận', SO_CONFIRMED: 'Đã xác nhận',
        SAMPLE_APPROVED: 'Đã duyệt mẫu', DEPOSITED: 'Đã cọc', PLANNED: 'Kế hoạch SX',
        IN_PRODUCTION: 'Đang SX', MANUFACTURING_COMPLETED: 'Xong SX',
        COMPLETED: 'Hoàn thành', DELIVERED: 'Đã giao',
        PARTIAL_DELIVERY: 'Giao một phần', CANCELLED: 'Đã huỷ',
    };
    assert.deepEqual(salesOrderStatusOptions(), Object.entries(labels).map(([value, label]) => ({ value, label })));
});

it('marks confirmed orders in blue', () => {
    assert.deepEqual(salesOrderStatus('SO_CONFIRMED'), { color: 'blue', label: 'Đã xác nhận' });
});

it('uses a neutral fallback for unknown codes', () => {
    for (const code of ['UNKNOWN', 'constructor']) {
        assert.deepEqual(salesOrderStatus(code), { color: 'default', label: 'Chưa xác định' });
    }
});

it('preserves the requested option order', () => {
    assert.deepEqual(salesOrderStatusOptions(['DELIVERED', 'SO_PENDING']), [
        { value: 'DELIVERED', label: 'Đã giao' },
        { value: 'SO_PENDING', label: 'Chờ xác nhận' },
    ]);
});
