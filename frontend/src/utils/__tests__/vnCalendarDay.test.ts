import assert from 'node:assert/strict';
import test from 'node:test';
import dayjs from 'dayjs';
import { vnCalendarDay, formatVnDateTime } from '../dateUtils.ts';
import { searchOrders } from '../salesOrderFilters.ts';
import { buildQuotationDraftPayload, buildPurchaseOrderDraftPayload } from '../../components/copilot/draftPayloads.ts';

const midnight = '2026-11-30T17:00:00.000Z';

test('order and PO drafts preserve Vietnam calendar dates on open and save', () => {
    const selected = vnCalendarDay(midnight);
    for (const date of [midnight, selected, '2026-12-01']) {
        assert.equal(buildQuotationDraftPayload({ order_date: date }).order_date, '2026-12-01');
        assert.equal(buildPurchaseOrderDraftPayload({ expected_delivery_date: date }).expected_delivery_date, '2026-12-01');
    }
    assert.equal(formatVnDateTime(midnight), '01/12/2026 00:00');
    assert.equal(formatVnDateTime(midnight, '-', 'YYMMDD-HHmmss'), '261201-000000');
    assert.equal(vnCalendarDay(midnight).format('MM/YYYY'), '12/2026');
});

test('one-day order filter includes midnight and the entire last day in Vietnam', () => {
    const rows = ['2026-11-30T16:59:59.999Z', midnight, '2026-12-01T16:59:59.999Z', '2026-12-01T17:00:00Z']
        .map(order_date => ({ status: 'COMPLETED', order_date }));
    const day = dayjs('2026-12-01');
    assert.deepEqual(searchOrders(rows, '', [day, day]), rows.slice(1, 3));
});
