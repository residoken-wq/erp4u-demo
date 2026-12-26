import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { salesOrderStatus } from '../salesOrderStatus.ts';

describe('salesOrderStatus', () => {
    it('returns expected color and Vietnamese label for every known status', () => {
        const expected: Record<string, { color: string; label: string }> = {
            LEAD: { color: 'geekblue', label: 'Khách tiềm năng' },
            QUOTATION: { color: 'orange', label: 'Báo Giá' },
            SO_PENDING: { color: 'processing', label: 'Mới' },
            SAMPLE_APPROVED: { color: 'cyan', label: 'Đã Duyệt' },
            DEPOSITED: { color: 'purple', label: 'Đã Cọc' },
            PLANNED: { color: 'geekblue', label: 'Kế Hoạch SX' },
            IN_PRODUCTION: { color: 'blue', label: 'Đang SX' },
            MANUFACTURING_COMPLETED: { color: 'gold', label: 'Xong SX' },
            COMPLETED: { color: 'success', label: 'Hoàn Thành' },
            DELIVERED: { color: 'geekblue', label: 'Đã Giao' },
            PARTIAL_DELIVERY: { color: 'cyan', label: 'Giao 1 Phần' },
            CANCELLED: { color: 'error', label: 'Hủy' },
        };

        for (const [status, meta] of Object.entries(expected)) {
            assert.deepEqual(salesOrderStatus(status), meta);
        }
    });

    it('falls back to default meta for unknown, empty, lowercase, or nullish statuses', () => {
        const fallback = { color: 'default', label: 'Chưa xác định' };
        for (const invalid of ['', 'UNKNOWN_STATUS', 'completed', 'so_pending', null, undefined]) {
            assert.deepEqual(salesOrderStatus(invalid as string), fallback);
        }
    });
});
