import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allocateAmount, buildReceiptAllocations, receiptAllocationError } from '../allocateAmount.ts';

const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);

describe('allocateAmount', () => {
    it('splits evenly into whole dong and keeps the total', () => {
        const parts = allocateAmount(1_000_000, [1, 1, 1]);
        assert.deepEqual(parts, [333_334, 333_333, 333_333]);
        assert.equal(sum(parts), 1_000_000);
    });

    it('splits proportionally to order totals', () => {
        const parts = allocateAmount(500_000, [300_000, 200_000, 100_000]);
        assert.equal(sum(parts), 500_000);
        assert.ok(parts.every(Number.isInteger));
        assert.deepEqual(parts, [250_000, 166_667, 83_333]);
    });

    it('falls back to an even split when all weights are zero or invalid', () => {
        assert.deepEqual(allocateAmount(10, [0, Number.NaN]), [5, 5]);
    });

    it('handles empty input and zero amount', () => {
        assert.deepEqual(allocateAmount(100, []), []);
        assert.deepEqual(allocateAmount(0, [1, 2]), [0, 0]);
    });
});

describe('buildReceiptAllocations / receiptAllocationError', () => {
    const orders = [
        { order_code: 'SO-TEST-01', total_amount: 300_000 },
        { order_code: 'SO-TEST-02', total_amount: 100_000 },
    ];

    it('builds allocations when the amount is typed after picking several orders', () => {
        assert.deepEqual(buildReceiptAllocations(['SO-TEST-01', 'SO-TEST-02'], 0, orders), []);
        const allocs = buildReceiptAllocations(['SO-TEST-01', 'SO-TEST-02'], 200_000, orders);
        assert.deepEqual(allocs, [
            { refCode: 'SO-TEST-01', amount: 150_000 },
            { refCode: 'SO-TEST-02', amount: 50_000 },
        ]);
        assert.equal(receiptAllocationError('INCOME', ['SO-TEST-01', 'SO-TEST-02'], allocs), null);
    });

    it('preserves fractional receipts and keeps whole đồng splits for integer receipts', () => {
        const codes = orders.map(order => order.order_code);
        assert.equal(buildReceiptAllocations([codes[0]], 1.005, orders)[0].amount, 1.01);
        assert.deepEqual(buildReceiptAllocations(codes, 100.49, orders).map(a => a.amount), [75.37, 25.12]);
        assert.deepEqual(buildReceiptAllocations(codes, 101, orders).map(a => a.amount), [76, 25]);
    });

    it('blocks a multi-order receipt with no allocations, but not single-order or expense', () => {
        assert.match(String(receiptAllocationError('INCOME', ['SO-TEST-01', 'SO-TEST-02'], [])), /phân bổ/);
        assert.equal(receiptAllocationError('INCOME', ['SO-TEST-01'], []), null);
        assert.equal(receiptAllocationError('EXPENSE', ['PO-TEST-01', 'PO-TEST-02'], []), null);
    });
});
