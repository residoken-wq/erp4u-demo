import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { createSalesPageGate, salesPageFallback, salesPageParams, type SalesPageFilters, type SalesKpiState } from '../salesPage.ts';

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

it('ignores stale pages and KPI responses arriving after the next filter', async () => {
    const states: SalesKpiState[] = [];
    let finish!: (value: typeof kpi) => void;
    const slow = new Promise<typeof kpi>(resolve => { finish = resolve; });
    const gate = createSalesPageGate(async params => params.q ? kpi : slow, state => states.push(state));
    const old = gate.begin(first);
    assert.deepEqual(old.params, { ...first, with_kpi: 0 });
    assert.equal(old.accept(pageData), pageData);
    const pending = old.loadKpi();
    const latest = gate.begin({ ...first, q: 'Demo' });
    old.cancel();
    assert.equal(old.current(), false);
    assert.equal(old.accept(pageData), undefined);
    assert.equal(latest.accept(pageData), pageData);
    await latest.loadKpi();
    finish({ ...kpi, count: 999 });
    await pending;
    assert.equal(states[states.length - 1], kpi);
    gate.begin(first);
    assert.equal(states[states.length - 1], 'loading');
    latest.cancel();
    assert.equal(latest.current(), false);
});

it('shares pending and completed KPI across pages and refreshes after reset', async () => {
    const calls: unknown[] = [];
    const states: SalesKpiState[] = [];
    const gate = createSalesPageGate(async params => {
        calls.push(params);
        return kpi;
    }, state => states.push(state));
    const start = gate.begin(first);
    assert.equal(start.accept(pageData), pageData);
    assert.equal(calls.length, 0);
    const pending = start.loadKpi();
    start.cancel();
    const second = gate.begin({ ...first, page: 2 });
    assert.deepEqual(second.params, { ...first, page: 2, with_kpi: 0 });
    const changed = { items: [{ id: 11 }], total: 24, groups: [{ ...pageData.groups[0], count: 49 }] };
    assert.equal(second.accept(changed), changed);
    await second.loadKpi();
    await pending;
    await gate.begin(first).loadKpi();
    assert.deepEqual(calls, [{ ...first, with_kpi: 'only' }]);
    assert.equal(states[states.length - 1], kpi);
    gate.reset();
    const reload = gate.begin(first);
    assert.equal(states[states.length - 1], 'loading');
    await reload.loadKpi();
    assert.equal(calls.length, 2);
});

it('keeps the page usable after KPI failure and retries only KPI', async () => {
    let attempts = 0;
    const states: SalesKpiState[] = [];
    const gate = createSalesPageGate(async () => {
        if (++attempts === 1) throw new Error('offline');
        return kpi;
    }, state => states.push(state));
    const request = gate.begin(first);
    const rows = request.accept(pageData);
    await request.loadKpi();
    assert.equal(states[states.length - 1], 'error');
    assert.equal(rows, pageData);
    assert.equal(request.current(), true);
    const retry = gate.retry();
    assert.equal(states[states.length - 1], 'loading');
    await retry;
    assert.equal(states[states.length - 1], kpi);
    assert.equal(attempts, 2);
});
