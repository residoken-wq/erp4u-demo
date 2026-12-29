import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createLatestGate, customerPageParams, lastValidPage, loadCustomerPage, pageToRetreatTo, parentLookupParams,
} from '../../utils/customerPaging.ts';

const base = { page: 1, pageSize: 10, q: '', sortOrder: 'descend' as const, showInactive: false };

test('params: page, page_size, sort, q, include_inactive', () => {
    assert.deepEqual(customerPageParams({ ...base, page: 3, q: 'abc', sortOrder: 'ascend', showInactive: true }),
        { include_inactive: 'true', page: '3', page_size: '10', sort: 'id:asc', q: 'abc' });
    assert.deepEqual(customerPageParams(base), { page: '1', page_size: '10', sort: 'id:desc' });
});

test('lastValidPage / pageToRetreatTo', () => {
    assert.equal(lastValidPage(0, 10), 1);
    assert.equal(lastValidPage(21, 10), 3);
    assert.equal(pageToRetreatTo(3, 20, 0, 10), 2); // xoá dòng cuối của trang 3
    assert.equal(pageToRetreatTo(1, 0, 0, 10), null);
    assert.equal(pageToRetreatTo(2, 20, 5, 10), null);
});

test('loadCustomerPage retreats to last valid page after deleting last row', async () => {
    const calls: Record<string, string>[] = [];
    const get = async (p: Record<string, string>) => {
        calls.push(p);
        return p.page === '3' ? { items: [], total: 20 } : { items: [{ id: 1 }], total: 20 };
    };
    const r = await loadCustomerPage(get, { ...base, page: 3 }, createLatestGate());
    assert.deepEqual(calls.map(c => c.page), ['3', '2']);
    assert.equal(r?.page, 2);
});

test('loadCustomerPage drops stale response', async () => {
    const gate = createLatestGate();
    let release!: () => void;
    const slow = new Promise<void>(r => { release = r; });
    const get = async (p: Record<string, string>) => {
        if (p.q === 'old') await slow;
        return { items: [{ id: p.q }], total: 1 };
    };
    const first = loadCustomerPage(get, { ...base, q: 'old' }, gate);
    const second = await loadCustomerPage(get, { ...base, q: 'new' }, gate);
    release();
    assert.equal(await first, null);
    assert.equal(second?.items[0].id, 'new');
});

test('gate aborts previous request signal', () => {
    const gate = createLatestGate();
    const a = gate.begin();
    gate.begin();
    assert.equal(a.signal.aborted, true);
    assert.equal(a.isCurrent(), false);
});

test('parent lookup params are page 1 by q, independent of table page', () => {
    assert.deepEqual(parentLookupParams('cty', true),
        { include_inactive: 'true', page: '1', page_size: '20', sort: 'id:desc', q: 'cty' });
});
