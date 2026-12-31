import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createDetailLookup, withOrderCustomer, type DetailLookupState } from '../salesDetailLookup.ts';

it('loads on demand, shares concurrent opens and caches even an empty result', async () => {
    let calls = 0;
    const lookup = createDetailLookup(async () => {
        calls++;
        return { data: [] };
    }, () => {});
    await Promise.resolve();
    assert.equal(calls, 0);
    const first = lookup.ensureLoaded();
    assert.equal(lookup.ensureLoaded(), first);
    await first;
    await lookup.ensureLoaded();
    assert.equal(calls, 1);
});

it('manual reload wins over an older request and keeps previous items on failure', async () => {
    const states: DetailLookupState[] = [];
    const items = [{ id: 1, name: 'Khách hàng Demo 01' }];
    let finish!: (value: { data: unknown }) => void;
    const old = new Promise<{ data: unknown }>(resolve => { finish = resolve; });
    const responses = [old, { data: items }, { data: null }, { data: [] }];
    const lookup = createDetailLookup(async () => responses.shift()!, state => states.push(state));
    const first = lookup.ensureLoaded();
    lookup.invalidate();
    await lookup.ensureLoaded();
    finish({ data: [] });
    await first;
    assert.deepEqual(states[states.length - 1], { items, loading: false, error: false });
    lookup.invalidate();
    assert.deepEqual(states[states.length - 1].items, items);
    await lookup.ensureLoaded();
    assert.deepEqual(states[states.length - 1], { items, loading: false, error: true });
    await lookup.ensureLoaded();
    assert.deepEqual(states[states.length - 1], { items: [], loading: false, error: false });
});

it('uses the order customer until the catalog contains it, without mutating the cache', () => {
    const customer = { id: 1, name: 'Khách hàng Demo 01', contacts: [] };
    const cache: any[] = [];
    assert.deepEqual(withOrderCustomer(cache, { customer }), [customer]);
    assert.deepEqual(cache, []);
    assert.deepEqual(withOrderCustomer([], { customer_id: 1, customer_name: customer.name }),
        [{ id: 1, name: customer.name }]);
    const latest = [{ ...customer, phone: '0900000001' }];
    assert.equal(withOrderCustomer(latest, { customer }), latest);
});
