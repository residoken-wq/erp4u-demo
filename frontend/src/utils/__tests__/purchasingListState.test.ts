import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import {
    parsePurchasingListState,
    serializePurchasingListState,
    type PurchasingListState,
} from '../purchasingListState.ts';

const sampleState: PurchasingListState = {
    activeTab: 'MATERIAL',
    searchText: 'NCC Demo 01',
    dateRange: [dayjs('2026-05-01'), dayjs('2026-05-31').endOf('day')],
    hideDelivered: false,
    supplierFilter: 15,
    sort: 'total_amount:desc',
    page: 3,
    pageSize: 50,
};

it('serializes calendar days and restores Dayjs values and all purchasing filters', () => {
    const raw = serializePurchasingListState(sampleState);
    assert.deepEqual(JSON.parse(raw).dateRange, ['2026-05-01', '2026-05-31']);
    const restored = parsePurchasingListState(raw);
    assert.deepEqual(restored, {
        ...sampleState,
        dateRange: [dayjs('2026-05-01'), dayjs('2026-05-31')],
    });
});

it('preserves cleared filters and NONE supplier filter', () => {
    const cleared: PurchasingListState = {
        ...sampleState,
        activeTab: 'OUTSOURCING',
        searchText: '',
        dateRange: [null, null],
        hideDelivered: true,
        supplierFilter: 'NONE',
        sort: 'created_at:desc',
        page: 1,
        pageSize: 20,
    };
    assert.deepEqual(parsePurchasingListState(serializePurchasingListState(cleared)), cleared);
});

it('discards missing, malformed or invalid session data', () => {
    for (const raw of [null, '', '{', 'null', '[]', '{}']) {
        assert.equal(parsePurchasingListState(raw), null);
    }
    const stored = JSON.parse(serializePurchasingListState(sampleState));
    for (const change of [
        { activeTab: 'UNKNOWN' },
        { searchText: 123 },
        { dateRange: ['2026-02-29', null] },
        { dateRange: ['2026-05-10', '2026-05-01'] },
        { dateRange: [null] },
        { hideDelivered: 'true' },
        { supplierFilter: 0 },
        { supplierFilter: 'INVALID' },
        { sort: 'id:asc' },
        { page: 0 },
        { page: 1.5 },
        { pageSize: 10 },
    ]) {
        assert.equal(parsePurchasingListState(JSON.stringify({ ...stored, ...change })), null);
    }
});

it('preserves API limits and resets only overflowing filters', () => {
    const stored = JSON.parse(serializePurchasingListState(sampleState));
    const restore = (n: number, length: number) => parsePurchasingListState(JSON.stringify({
        ...stored, page: n, supplierFilter: n, searchText: 'x'.repeat(length),
    }))!;
    const max = restore(2147483647, 200);
    assert.equal(max.page, 2147483647);
    assert.equal(max.supplierFilter, 2147483647);
    assert.equal(max.searchText.length, 200);
    const over = restore(2147483648, 201);
    assert.equal(over.page, 1);
    assert.equal(over.supplierFilter, 'ALL');
    assert.equal(over.searchText, '');
    assert.equal(over.activeTab, sampleState.activeTab);
});
