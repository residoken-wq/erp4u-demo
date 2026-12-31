import test from 'node:test';
import assert from 'node:assert/strict';
import { daysLate, planDaysLate, summarizePlans, summarizePurchases } from '../productionFigures.ts';

const NOW = '2026-12-31T03:00:00Z';

test('trễ tính theo ngày Việt Nam, đúng ngày hẹn chưa trễ', () => {
    assert.equal(daysLate('2026-12-31', NOW), 0);
    assert.equal(daysLate('2026-12-30', NOW), 1);
    assert.equal(daysLate('2027-01-02', NOW), 0);
    assert.equal(daysLate(null, NOW), 0);
    // 18:00 UTC ngày 31/12 đã là 01/01 ở Việt Nam.
    assert.equal(daysLate('2026-12-31', '2026-12-31T18:00:00Z'), 1);
});

test('kế hoạch đếm theo trạng thái máy chủ đang dùng, kế hoạch đã đóng không bao giờ quá hạn', () => {
    const plans = [
        { status: 'DRAFT', vendor_id: null, committed_finish_date: null },
        { status: 'WAITING_VENDOR', vendor_id: 1, committed_finish_date: '2026-12-01' },
        { status: 'IN_PRODUCTION', vendor_id: 1, committed_finish_date: '2026-12-31' },
        { status: 'QC', vendor_id: 1, committed_finish_date: '2026-12-20' },
        { status: 'CLOSED', vendor_id: null, committed_finish_date: '2026-11-01' },
    ];
    const s = summarizePlans(plans, NOW);
    assert.deepEqual([s.running.length, s.finished.length, s.overdue.length, s.needDecision.length], [2, 1, 2, 2]);
    assert.equal(planDaysLate(plans[4], NOW), 0);
});

test('đơn gộp không bị cộng hai lần, đơn hủy không cộng, giao một phần vẫn có thể quá hạn', () => {
    const s = summarizePurchases([
        { id: 1, type: 'POOLED', status: 'CONFIRMED', total_amount: '300', paid_amount: '30', expected_delivery_date: '2026-12-01' },
        { id: 2, parent_po_id: 1, type: 'MATERIAL', status: 'DRAFT', total_amount: '100.5', paid_amount: '10', expected_delivery_date: '2026-12-01' },
        { type: 'MATERIAL', status: 'PARTIAL_DELIVERED', total_amount: 199.5, paid_amount: 20, expected_delivery_date: '2026-12-30' },
        { type: 'OUTSOURCING', status: 'DELIVERED', total_amount: 50, paid_amount: null, expected_delivery_date: '2026-12-01' },
        { type: 'MATERIAL', status: 'CANCELLED', total_amount: 999, paid_amount: 0, expected_delivery_date: '2026-12-01' },
        { type: 'MATERIAL', status: 'DRAFT', total_amount: 1, paid_amount: 0, expected_delivery_date: '2026-12-01' },
    ], NOW);
    assert.deepEqual([s.total, s.paid, s.material, s.outsourcing, s.overdue.length], [351, 30, 301, 50, 2]);
});

test('đơn gộp trễ khi một đơn con quá hẹn, dù đơn gộp không ghi ngày và đơn con còn nháp', () => {
    const s = summarizePurchases([
        { id: 1, type: 'POOLED', status: 'CONFIRMED', expected_delivery_date: null },
        { id: 2, parent_po_id: 1, type: 'MATERIAL', status: 'DRAFT', expected_delivery_date: '2026-12-20' },
        { id: 3, parent_po_id: 1, type: 'MATERIAL', status: 'DRAFT', expected_delivery_date: '2026-12-21' },
    ], NOW);
    assert.deepEqual(s.overdue.map(o => o.id), [1]);
});
