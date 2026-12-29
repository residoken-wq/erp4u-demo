import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { createSalesPageGate, salesPageFallback, salesPageParams, type SalesPageFilters } from '../salesPage.ts';

const filters: SalesPageFilters = {
    searchText: '', dateRange: [null, null], group: 'ALL', statuses: [], source: 'ALL',
};
const kpi = { totalRevenue: 100, totalPaid: 40, totalRemaining: 60, count: 25, processingCount: 3 };
const pageData = { items: [{ id: 1 }], groups: [{ value: 'ALL' as const, label: 'Tất cả', count: 50 }], total: 25 };
const first = salesPageParams(filters, 1, 10);

it('sends the page and active filters with calendar days and comma-separated statuses', () => {
    assert.deepEqual(first, { page: 1, page_size: 10, group: 'ALL', source: 'ALL' });
    assert.deepEqual(salesPageParams({
        searchText: ' Demo ', group: 'PROCESSING', statuses: ['SO_PENDING', 'PLANNED'], source: 'WEBSITE',
        dateRange: [dayjs('2024-02-01'), dayjs('2024-02-29').endOf('day')],
    }, 2, 20), {
        page: 2, page_size: 20, q: ' Demo ', from: '2024-02-01', to: '2024-02-29',
        group: 'PROCESSING', status: 'SO_PENDING,PLANNED', source: 'WEBSITE',
    });
    assert.deepEqual(salesPageParams({ ...filters, dateRange: [dayjs(), null] }, 1, 10), first);
});

it('backs up only on empty pages and always makes progress even with a stale total', () => {
    const empty = { ...pageData, items: [] };
    assert.equal(salesPageFallback(3, 10, pageData), 3);
    assert.equal(salesPageFallback(9, 10, empty), 3);
    assert.equal(salesPageFallback(3, 10, empty), 2);
    assert.equal(salesPageFallback(3, 10, { ...empty, total: 0 }), 1);
    assert.equal(salesPageFallback(1, 10, empty), 1);
});

it('ignores late data and errors, including while the new search is debouncing', () => {
    const gate = createSalesPageGate();
    const old = gate.begin(first);
    const latest = gate.begin({ ...first, q: 'Demo' });
    old.cancel();
    assert.equal(latest.current(), true);
    latest.accept({ ...pageData, kpi });
    assert.equal(old.current(), false);
    assert.equal(old.accept({ ...pageData, kpi: { ...kpi, count: 999 } }), undefined);
    const next = gate.begin({ ...first, q: 'Demo', page: 2 });
    assert.equal(next.accept(pageData)?.kpi, kpi);
    gate.reset();
    assert.equal(next.current(), false);
    assert.equal(next.accept(pageData), undefined);
    const pending = gate.begin(first);
    pending.cancel();
    assert.equal(pending.current(), false);
});

it('retains only KPI on a page turn, using fresh rows, total and groups', () => {
    const gate = createSalesPageGate();
    const start = gate.begin(first);
    assert.deepEqual(start.params, first);
    start.accept({ ...pageData, kpi });
    const second = gate.begin({ ...first, page: 2 });
    assert.deepEqual(second.params, { ...first, page: 2, with_kpi: 0 });
    const changed = { items: [{ id: 11 }], total: 24, groups: [{ ...pageData.groups[0], count: 49 }] };
    assert.deepEqual(second.accept(changed), { ...changed, kpi });
    const newer = { ...kpi, count: 24 };
    assert.equal(gate.begin(first).accept({ ...pageData, kpi: newer })?.kpi, newer);
});

it('requires a fresh KPI for filters, size, retry and after a mutation even when switching pages', () => {
    for (const params of [first, { ...first, page: 2, page_size: 20 }, { ...first, page: 2, q: 'Demo' }]) {
        const gate = createSalesPageGate();
        gate.begin(first).accept({ ...pageData, kpi });
        assert.deepEqual(gate.begin(params).params, params);
    }
    const gate = createSalesPageGate();
    gate.begin(first).accept({ ...pageData, kpi });
    const pending = gate.begin({ ...first, page: 2 });
    gate.reset();
    assert.equal(pending.accept(pageData), undefined);
    const reload = gate.begin({ ...first, page: 3 });
    assert.equal('with_kpi' in reload.params, false);
    assert.throws(() => reload.accept(pageData));
    assert.deepEqual(gate.begin(first).params, first);
});
