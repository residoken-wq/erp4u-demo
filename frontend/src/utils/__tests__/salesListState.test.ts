import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { parseSalesListState, serializeSalesListState, type SalesListState } from '../salesListState.ts';

const filters: SalesListState = {
    group: 'PROCESSING', statuses: ['SO_PENDING', 'DEPOSITED'], source: 'WEBSITE',
    showReturns: true, searchText: 'Đơn Demo', selectedYear: 2024, selectedMonth: 2,
    dateRange: [dayjs('2024-02-01'), dayjs('2024-02-29').endOf('day')],
};

it('persists local calendar days and restores Dayjs values and all filters', () => {
    const raw = serializeSalesListState(filters);
    assert.deepEqual(JSON.parse(raw).dateRange, ['2024-02-01', '2024-02-29']);
    const restored = parseSalesListState(raw);
    assert.ok(restored);
    assert.deepEqual(restored, { ...filters, dateRange: [dayjs('2024-02-01'), dayjs('2024-02-29')] });
});

it('preserves cleared filters', () => {
    const cleared: SalesListState = {
        ...filters, dateRange: [null, null], selectedMonth: null, searchText: '',
        statuses: [], group: 'ALL', source: 'ALL', showReturns: false,
    };
    assert.deepEqual(parseSalesListState(serializeSalesListState(cleared)), cleared);
});

it('discards missing, malformed or invalid session data', () => {
    for (const raw of [null, '', '{', 'null', '[]', '{}']) assert.equal(parseSalesListState(raw), null);
    const stored = JSON.parse(serializeSalesListState(filters));
    for (const change of [
        { group: 'UNKNOWN' }, { statuses: 'SO_PENDING' }, { statuses: ['SO_PENDING', 1] },
        { dateRange: ['2023-02-29', null] }, { dateRange: ['2024-2-01', null] },
        { dateRange: ['2024-02-02', '2024-02-01'] }, { dateRange: [null] },
        { source: 'OTHER' }, { searchText: 1 }, { showReturns: 'false' },
        { selectedMonth: 0 }, { selectedMonth: 13 }, { selectedYear: '2024' },
    ]) assert.equal(parseSalesListState(JSON.stringify({ ...stored, ...change })), null);
});
