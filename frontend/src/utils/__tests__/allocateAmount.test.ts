import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    allocateAmount,
    buildReceiptAllocations,
    getExistingReceiptAllocations,
    planReceiptAllocations,
    dropZeroAllocations,
    receiptAllocationError,
    receiptAllocationRows,
} from '../allocateAmount.ts';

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

describe('buildReceiptAllocations / receiptAllocationError (legacy & EXPENSE)', () => {
    const orders = [
        { order_code: 'SO-TEST-01', total_amount: 300_000, remaining_amount: 50_000, order_date: '2026-12-01', id: 1 },
        { order_code: 'SO-TEST-02', total_amount: 100_000, remaining_amount: 100_000, order_date: '2026-12-05', id: 2 },
    ];

    it('keeps proportional split when type is omitted or EXPENSE', () => {
        assert.deepEqual(buildReceiptAllocations(['SO-TEST-01', 'SO-TEST-02'], 0, orders), []);
        const allocs = buildReceiptAllocations(['SO-TEST-01', 'SO-TEST-02'], 200_000, orders);
        assert.deepEqual(allocs, [
            { refCode: 'SO-TEST-01', amount: 150_000 },
            { refCode: 'SO-TEST-02', amount: 50_000 },
        ]);
        const expenseAllocs = buildReceiptAllocations(['SO-TEST-01', 'SO-TEST-02'], 200_000, orders, { type: 'EXPENSE' });
        assert.deepEqual(expenseAllocs, [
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

describe('planReceiptAllocations for INCOME (oldest-first payoff)', () => {
    it('pays off oldest order first regardless of selection order (6M across 1M old and 10M new)', () => {
        const orders = [
            { id: 10, order_code: 'SO-A', order_date: '2026-12-01T08:00:00Z', total_amount: 5_000_000, remaining_amount: 1_000_000 },
            { id: 11, order_code: 'SO-B', order_date: '2026-12-05T08:00:00Z', total_amount: 10_000_000, remaining_amount: 10_000_000 },
        ];
        const plan = planReceiptAllocations(['SO-B', 'SO-A'], 6_000_000, orders, { type: 'INCOME' });
        assert.equal(plan.mode, 'oldest_first');
        assert.deepEqual(plan.allocations, [
            { refCode: 'SO-A', amount: 1_000_000 },
            { refCode: 'SO-B', amount: 5_000_000 },
        ]);
        assert.deepEqual(plan.zeroAmountCodes, []);
        assert.equal(plan.excessAmount, 0);
        assert.equal(plan.missingDebtInfo, false);
    });

    it('omits 0-dong lines and reports zero-amount orders when receipt is less than first order debt', () => {
        const orders = [
            { id: 1, order_code: 'SO-OLD', order_date: '2026-12-01', total_amount: 2_000_000, remaining_amount: 1_000_000 },
            { id: 2, order_code: 'SO-NEW', order_date: '2026-12-02', total_amount: 10_000_000, remaining_amount: 10_000_000 },
        ];
        const plan = planReceiptAllocations(['SO-OLD', 'SO-NEW'], 600_000, orders, { type: 'INCOME' });
        assert.deepEqual(plan.allocations, [{ refCode: 'SO-OLD', amount: 600_000 }]);
        assert.deepEqual(plan.zeroAmountCodes, ['SO-NEW']);
        assert.equal(receiptAllocationError('INCOME', ['SO-OLD', 'SO-NEW'], plan.allocations), null);
    });

    it('places excess over total debt onto the newest order and reports excessAmount', () => {
        const orders = [
            { id: 1, order_code: 'SO-OLD', order_date: '2026-12-01', total_amount: 2_000_000, remaining_amount: 1_000_000 },
            { id: 2, order_code: 'SO-NEW', order_date: '2026-12-03', total_amount: 5_000_000, remaining_amount: 2_000_000 },
        ];
        const plan = planReceiptAllocations(['SO-OLD', 'SO-NEW'], 4_500_000, orders, { type: 'INCOME' });
        assert.deepEqual(plan.allocations, [
            { refCode: 'SO-OLD', amount: 1_000_000 },
            { refCode: 'SO-NEW', amount: 3_500_000 },
        ]);
        assert.equal(plan.excessAmount, 1_500_000);
        assert.equal(plan.excessTargetCode, 'SO-NEW');
    });

    it('breaks equal order_date ties by smaller id', () => {
        const orders = [
            { id: 25, order_code: 'SO-25', order_date: '2026-12-10T00:00:00.000Z', total_amount: 5_000_000, remaining_amount: 2_000_000 },
            { id: 12, order_code: 'SO-12', order_date: '2026-12-10T00:00:00.000Z', total_amount: 5_000_000, remaining_amount: 1_500_000 },
        ];
        const plan = planReceiptAllocations(['SO-25', 'SO-12'], 2_000_000, orders, { type: 'INCOME' });
        assert.deepEqual(plan.allocations, [
            { refCode: 'SO-12', amount: 1_500_000 },
            { refCode: 'SO-25', amount: 500_000 },
        ]);
    });

    it('uses server remaining_amount (already reduced by returns) and treats negative remaining as 0', () => {
        const orders = [
            // Don A tong 5tr, tra hang 4tr, da thu 1.5tr -> remaining_amount am (-500k) coi la 0
            { id: 1, order_code: 'SO-RET-NEG', order_date: '2026-12-01', total_amount: 5_000_000, remaining_amount: -500_000 },
            // Don B tong 5tr, tra hang 2tr -> remaining_amount con 3tr
            { id: 2, order_code: 'SO-RET-POS', order_date: '2026-12-02', total_amount: 5_000_000, remaining_amount: 3_000_000 },
        ];
        const plan = planReceiptAllocations(['SO-RET-NEG', 'SO-RET-POS'], 2_000_000, orders, { type: 'INCOME' });
        assert.deepEqual(plan.allocations, [{ refCode: 'SO-RET-POS', amount: 2_000_000 }]);
        assert.deepEqual(plan.zeroAmountCodes, ['SO-RET-NEG']);
    });

    it('keeps exact total down to xu when receipt or remaining amounts have fractional decimals', () => {
        const orders = [
            { id: 1, order_code: 'SO-1', order_date: '2026-12-01', total_amount: 100, remaining_amount: 40.25 },
            { id: 2, order_code: 'SO-2', order_date: '2026-12-02', total_amount: 200, remaining_amount: 100.50 },
        ];
        const plan = planReceiptAllocations(['SO-1', 'SO-2'], 100.49, orders, { type: 'INCOME' });
        assert.deepEqual(plan.allocations, [
            { refCode: 'SO-1', amount: 40.25 },
            { refCode: 'SO-2', amount: 60.24 },
        ]);
        assert.equal(Math.round(sum(plan.allocations.map(a => a.amount)) * 100), 10049);
    });

    it('adds back existing COMPLETED receipt allocations before re-allocating on edit', () => {
        const orders = [
            // Hien may chu bao SO-1 con no 1tr, SO-2 con no 3tr (sau khi da tru phieu cu 1tr/2tr)
            { id: 1, order_code: 'SO-1', order_date: '2026-12-01', total_amount: 2_000_000, remaining_amount: 1_000_000 },
            { id: 2, order_code: 'SO-2', order_date: '2026-12-02', total_amount: 5_000_000, remaining_amount: 3_000_000 },
        ];
        const existingCompleted = {
            type: 'INCOME',
            status: 'COMPLETED',
            is_external_order: false,
            allocations: [
                { refCode: 'SO-1', amount: 1_000_000 },
                { refCode: 'SO-2', amount: 2_000_000 },
            ],
        };
        const plan = planReceiptAllocations(['SO-1', 'SO-2'], 4_000_000, orders, {
            type: 'INCOME',
            existingAllocations: getExistingReceiptAllocations(existingCompleted),
        });
        // Cong tra: SO-1 thanh 2tr, SO-2 thanh 5tr -> thu 4tr chia 2tr / 2tr
        assert.deepEqual(plan.allocations, [
            { refCode: 'SO-1', amount: 2_000_000 },
            { refCode: 'SO-2', amount: 2_000_000 },
        ]);

        // Phieu DRAFT chua tru vao remaining_amount thi khong cong tra
        const existingDraft = { ...existingCompleted, status: 'DRAFT' };
        assert.deepEqual(getExistingReceiptAllocations(existingDraft), []);
    });

    it('falls back to proportional split across the entire voucher when any order lacks remaining_amount', () => {
        const orders = [
            { id: 1, order_code: 'SO-1', order_date: '2026-12-01', total_amount: 300_000, remaining_amount: 100_000 },
            { id: 2, order_code: 'SO-2', order_date: '2026-12-02', total_amount: 100_000 },
        ];
        const plan = planReceiptAllocations(['SO-1', 'SO-2', 'SO-MISSING'], 200_000, orders, { type: 'INCOME' });
        assert.equal(plan.mode, 'proportional_fallback');
        assert.equal(plan.missingDebtInfo, true);
        assert.deepEqual(plan.missingDebtCodes, ['SO-2', 'SO-MISSING']);
        assert.equal(sum(plan.allocations.map(a => a.amount)), 200_000);
        assert.ok(plan.allocations.every(a => a.amount > 0));
    });
});

it('đơn được chia 0 đ vẫn có dòng để sửa tay, khi gửi thì bỏ dòng 0 đ', () => {
    const plan = planReceiptAllocations(['SO-MOI', 'SO-CU'], 80_000, [
        { id: 1, order_code: 'SO-CU', order_date: '2026-12-01', remaining_amount: 100_000 },
        { id: 2, order_code: 'SO-MOI', order_date: '2026-12-05', remaining_amount: 200_000 },
    ], { type: 'INCOME' });
    const rows = receiptAllocationRows(plan);
    assert.deepEqual(rows, [{ refCode: 'SO-CU', amount: 80_000 }, { refCode: 'SO-MOI', amount: 0 }]);
    assert.deepEqual(dropZeroAllocations(rows), [{ refCode: 'SO-CU', amount: 80_000 }]);
    rows[0].amount = 40_000; rows[1].amount = 40_000;
    assert.deepEqual(dropZeroAllocations(rows), rows);
});

it('khách đã trả dư đơn: phần của phiếu đang sửa chỉ bù lại đúng số còn nợ thật', () => {
    const plan = planReceiptAllocations(['SO-CU', 'SO-MOI'], 1_500, [
        { id: 1, order_code: 'SO-CU', order_date: '2026-12-01', remaining_amount: -500 },
        { id: 2, order_code: 'SO-MOI', order_date: '2026-12-05', remaining_amount: 2_000 },
    ], { type: 'INCOME', existingAllocations: [{ refCode: 'SO-CU', amount: 1_500 }] });
    assert.deepEqual(plan.allocations, [{ refCode: 'SO-CU', amount: 1_000 }, { refCode: 'SO-MOI', amount: 500 }]);
});
