import assert from 'node:assert/strict';
import test from 'node:test';
import { formOrders, lookupCodes, lookupReferences, orderOptions, orderParams, referenceCodes, rememberOrders, scheduleOrderSearch } from '../orderLookup.ts';
import { createLatestGate } from '../customerPaging.ts';
import { buildReceiptAllocations } from '../allocateAmount.ts';
import { orderKind } from '../orderVoucher.ts';
import { pickerLabel, pickerOrders, sampleReferenceType } from '../orderLookup.ts';

test('design keeps the linked cancelled order label across pages without changing result order', () => {
    const old = { id: 7, order_code: 'SO-7', customer: { name: 'Demo' }, status: 'CANCELLED' };
    const page = [{ id: 5 }, { id: 3 }];
    const result = pickerOrders(page, 'design', null, 7, old);
    assert.deepEqual(result.choices, page);
    assert.equal(pickerLabel(result.saved, 'design'), 'SO-7 — Demo');
    assert.equal(pickerLabel(page[0], 'design'), '#5');
    assert.equal(pickerOrders(page, 'design', null, 3, old).saved, undefined);
    assert.equal(pickerOrders(page, 'design', null, undefined, old).saved, undefined);
});

test('sample filters by customer, retains reference type on selection and clears it on removal', () => {
    const quote = { id: 1, customer_id: 4, status: 'QUOTATION', order_code: 'BG-1' };
    const order = { id: 2, customer_id: 5, status: 'CANCELLED', order_code: 'SO-2' };
    const page = [order, quote];
    const { choices, current } = pickerOrders(page, 'sample', 4, 1, order);
    assert.deepEqual(choices, [quote]);
    assert.equal(pickerLabel(current, 'sample'), 'BG-1 (Báo giá)');
    assert.equal(sampleReferenceType(current), 'QUOTE');
    assert.equal(pickerLabel(order, 'sample'), 'SO-2 (SO)');
    assert.equal(sampleReferenceType(order), 'SO');
    assert.equal(sampleReferenceType(), undefined);
    assert.deepEqual(pickerOrders(page, 'sample', null, 1, quote).choices, []);
    const limited = { id: 1, label: 'BG-1 — Demo' };
    assert.equal(pickerLabel(pickerOrders([limited], 'lookup', 4, 1, null).current, 'lookup'), limited.label);
});

test('order search forwards 403 for retry and ignores late errors', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const gate = createLatestGate();
    const events: unknown[] = [];
    const record = (value: unknown) => events.push(value);
    const denied = { response: { status: 403 } };
    const cancel = scheduleOrderSearch(gate, async () => { throw denied; }, record, record);
    t.mock.timers.tick(300);
    await Promise.resolve();
    cancel();
    const stale = scheduleOrderSearch(gate, async () => { throw Error(); }, record, record);
    t.mock.timers.tick(300);
    stale();
    const close = scheduleOrderSearch(gate, async () => 'ok', record, record);
    t.mock.timers.tick(300);
    await Promise.resolve();
    assert.deepEqual(events, [denied, 'ok']);
    close();
});

test('reference lookup batches 200 unique codes, limits concurrency and maps lightweight rows', async () => {
    const codes = Array.from({ length: 801 }, (_, i) => `SO-${i}`);
    const sizes: number[] = [];
    let active = 0, peak = 0;
    const rows = await lookupReferences([...codes, ' so-0 '], async params => {
        const batch: string[] = JSON.parse(params.codes);
        sizes.push(batch.length);
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        return batch.map(code => ({ id: Number(code.slice(3)), code, customerName: 'Demo', status: 'DRAFT' }));
    });
    assert.equal(peak, 4);
    assert.deepEqual(sizes, [200, 200, 200, 200, 1]);
    assert.deepEqual(rows, codes.map((order_code, id) => ({ id, order_code, customer_name: 'Demo' })));
});

test('copy search waits 300 ms and ignores late responses after changing filters', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const gate = createLatestGate();
    const shown: string[] = [];
    let resolveOld!: (value: string) => void;
    const cancel = scheduleOrderSearch(gate, () => new Promise<string>(resolve => { resolveOld = resolve; }),
        value => shown.push(value), () => assert.fail());
    t.mock.timers.tick(299);
    assert.equal(typeof resolveOld, 'undefined');
    t.mock.timers.tick(1);
    cancel();
    const close = scheduleOrderSearch(gate, async () => 'new', value => shown.push(value), () => assert.fail());
    t.mock.timers.tick(300);
    await Promise.resolve();
    resolveOld('old');
    await Promise.resolve();
    assert.deepEqual(shown, ['new']);
    close();
});

test('copy search sends customer, keyword and current order exclusion on each page', () => {
    assert.deepEqual(orderParams(3, 8, ' DEMO ', 7, 11), {
        page: 3, page_size: 8, q: 'DEMO', customer_id: 7, exclude_id: 11, with_kpi: 0,
    });
    assert.deepEqual(orderParams(1, 8, '', 'ALL'), { page: 1, page_size: 8, q: '', with_kpi: 0 });
});

test('finance resolves references in batches, including allocation-only vouchers', async () => {
    const codes = referenceCodes([{ reference_code: ' DEMO-1, DEMO-2' },
        { reference_code: ['DEMO-2'] }, { allocations: [{ refCode: 'DEMO-3' }] }]);
    assert.deepEqual(codes, ['DEMO-1', 'DEMO-2', 'DEMO-3']);
    codes.push(...Array.from({ length: 98 }, (_, i) => 'SO-DEMO-' + i));
    const sizes: number[] = [];
    const rows = await lookupCodes([...codes, ' demo-1 ', 'so-demo-97'], async params => {
        const batch: string[] = JSON.parse(params.codes);
        sizes.push(batch.length);
        assert.equal(params.page, 1);
        return { items: batch.map(order_code => ({ order_code })), total: batch.length };
    });
    assert.deepEqual(sizes, [100, 1]);
    assert.deepEqual(rows.map(o => o.order_code), codes);
});

for (const count of [250, 650]) {
    test('parallel lookup preserves batch order for ' + count + ' codes', async () => {
        const codes = Array.from({ length: count }, (_, i) => 'DEMO-' + i);
        let active = 0, peak = 0;
        let release!: () => void;
        const first = new Promise<void>(resolve => { release = resolve; });
        const lookup = lookupCodes(codes, async params => {
            const items = JSON.parse(params.codes);
            peak = Math.max(peak, ++active);
            if (items[0] === codes[0]) await first;
            else await Promise.resolve();
            active--;
            return { items, total: items.length };
        });
        await Promise.resolve();
        release();
        assert.deepEqual(await lookup, codes);
        assert.equal(peak, count === 250 ? 3 : 4);
    });
}

test('abort stops new batches and further pages', async () => {
    const controller = new AbortController();
    let calls = 0;
    const lookup = lookupCodes(Array.from({ length: 501 }, (_, i) => 'DEMO-' + i), async () => {
        calls++;
        return { items: [1], total: 101 };
    }, controller.signal);
    controller.abort();
    await assert.rejects(lookup, { name: 'AbortError' });
    assert.equal(calls, 4);
});

test('three consecutive suggestions allocate immediately, only manual codes need lookup', async () => {
    let cache = new Map<string, any>();
    const codes: string[] = [];
    const calls: string[][] = [];
    async function select(code: string) {
        codes.push(code);
        const { missing } = formOrders(codes, cache);
        const rows = await lookupCodes(missing, async params => {
            calls.push(JSON.parse(params.codes));
            return { items: [{ order_code: 'MANUAL', total_amount: 100 }], total: 1 };
        });
        cache = rememberOrders(cache, rows, missing);
        return formOrders(codes, cache).items;
    }
    for (const code of ['DEMO-1', 'DEMO-2', 'DEMO-3']) {
        cache = rememberOrders(cache, [{ order_code: code, total_amount: 100 }]);
        const items = await select(code);
        assert.deepEqual(buildReceiptAllocations(codes, codes.length * 100, items).map(a => a.amount), codes.map(() => 100));
    }
    assert.deepEqual(calls, []);
    assert.equal((await select('manual')).length, 4);
    assert.deepEqual(calls, [['manual']]);
    assert.deepEqual(formOrders(codes, cache).missing, []);
    assert.deepEqual(formOrders(codes, new Map()).missing, codes);
});

test('finance retains off-page selections and allocates by total independently of remaining', () => {
    const a = { order_code: 'DEMO-1', total_amount: 300, remaining_amount: 12 };
    const b = { order_code: 'DEMO-2', total_amount: 100, remaining_amount: 88 };
    const orders = orderOptions([a, b], [b, { order_code: 'DEMO-3' }]);
    assert.equal(orders.length, 3);
    assert.equal(orders[0].remaining_amount, 12);
    assert.equal(orderKind(['DEMO-1'], orders), 'SALES');
    assert.deepEqual(buildReceiptAllocations(['DEMO-1', 'DEMO-2'], 100, orders).map(a => a.amount), [75, 25]);
});

test('options drop case-only duplicates and keep the code already on the voucher', () => {
    const options = orderOptions([{ order_code: 'so-001' }], [{ order_code: 'SO-001' }, { order_code: 'SO-002' }]);
    assert.deepEqual(options.map(o => o.order_code), ['so-001', 'SO-002']);
});
